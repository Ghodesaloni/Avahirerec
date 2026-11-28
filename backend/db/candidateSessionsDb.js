const { getPool } = require("./postgres");

class CandidateSessionsDatabase {
  async getAll(filters = {}) {
    const p = getPool();
    try {
      let query = "SELECT * FROM public.candidate_portal_sessions";
      const params = [];
      const conditions = [];

      if (filters.linkCode) {
        params.push(filters.linkCode);
        conditions.push(`link_code = $${params.length}`);
      }
      if (filters.email) {
        params.push(filters.email.toLowerCase());
        conditions.push(`LOWER(candidate_email) = $${params.length}`);
      }
      if (filters.status) {
        params.push(filters.status);
        conditions.push(`status = $${params.length}`);
      }

      if (conditions.length > 0) {
        query += " WHERE " + conditions.join(" AND ");
      }
      query += " ORDER BY created_at DESC";

      const res = await p.query(query, params);
      return res.rows.map(this._mapRow);
    } catch (err) {
      console.warn("PostgreSQL candidate sessions getAll error:", err.message);
      return [];
    }
  }

  async getById(id) {
    if (!id) return null;
    const p = getPool();
    try {
      const res = await p.query(
        "SELECT * FROM public.candidate_portal_sessions WHERE id = $1 OR link_code = $1 LIMIT 1",
        [id]
      );
      if (res.rows.length > 0) {
        return this._mapRow(res.rows[0]);
      }
      return null;
    } catch (err) {
      console.warn("PostgreSQL candidate sessions getById error:", err.message);
      return null;
    }
  }

  async getByLinkCode(linkCode) {
    if (!linkCode) return null;
    const p = getPool();
    try {
      const res = await p.query(
        "SELECT * FROM public.candidate_portal_sessions WHERE LOWER(link_code) = LOWER($1) ORDER BY created_at DESC LIMIT 1",
        [linkCode.trim()]
      );
      if (res.rows.length > 0) {
        return this._mapRow(res.rows[0]);
      }
      return null;
    } catch (err) {
      console.warn("PostgreSQL candidate sessions getByLinkCode error:", err.message);
      return null;
    }
  }

  async createOrUpdate(data) {
    const id = data.id || `sess-${Date.now()}`;
    const linkCode = data.linkCode || "akc123";
    const candidateName = data.candidateName || data.name || "Candidate";
    const candidateEmail = (data.candidateEmail || data.email || "").toLowerCase().trim();
    const candidatePhone = data.candidatePhone || data.phone || "";
    const role = data.role || "Software Engineer";
    const company = data.company || "AvaHire Tech";
    const status = data.status || "In Progress";
    const systemCheckStatus = data.systemCheckStatus || null;
    const overallScore = data.overallScore !== undefined ? data.overallScore : (data.score !== undefined ? data.score : 94);
    const techDepthScore = data.techDepthScore || "9.2 / 10";
    const clarityScore = data.clarityScore || "9.5 / 10";
    const recommendation = data.recommendation || "Recommended for Senior Technical Review";
    const elapsedSeconds = data.elapsedSeconds || 0;
    const transcripts = data.transcripts || data.transcript || [];
    const evaluationBreakdown = data.evaluationBreakdown || [
      { category: "System Architecture & Scalability", score: 95, weight: "35%" },
      { category: "Data Structures & Performance", score: 92, weight: "30%" },
      { category: "Engineering Collaboration & Communication", score: 96, weight: "20%" },
      { category: "Code Quality & Resiliency", score: 94, weight: "15%" }
    ];

    const warning_count = data.warning_count !== undefined ? data.warning_count : (data.warningCount || 0);
    const termination_reason = data.termination_reason || data.terminationReason || null;
    const violations = data.violations || [];
    const proctoring_status = data.proctoring_status || data.proctoringStatus || (status === "Meeting Terminated" ? "Terminated" : "Clear");

    const p = getPool();
    try {
      const query = `
        INSERT INTO public.candidate_portal_sessions (
          id, link_code, candidate_name, candidate_email, candidate_phone, role, company,
          status, system_check_status, overall_score, tech_depth_score, clarity_score,
          recommendation, elapsed_seconds, transcripts, evaluation_breakdown,
          warning_count, termination_reason, violations, proctoring_status,
          completed_at, updated_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, NOW())
        ON CONFLICT (id) DO UPDATE SET
          link_code = EXCLUDED.link_code,
          candidate_name = EXCLUDED.candidate_name,
          candidate_email = EXCLUDED.candidate_email,
          candidate_phone = EXCLUDED.candidate_phone,
          role = EXCLUDED.role,
          company = EXCLUDED.company,
          status = EXCLUDED.status,
          system_check_status = EXCLUDED.system_check_status,
          overall_score = EXCLUDED.overall_score,
          tech_depth_score = EXCLUDED.tech_depth_score,
          clarity_score = EXCLUDED.clarity_score,
          recommendation = EXCLUDED.recommendation,
          elapsed_seconds = EXCLUDED.elapsed_seconds,
          transcripts = EXCLUDED.transcripts,
          evaluation_breakdown = EXCLUDED.evaluation_breakdown,
          warning_count = EXCLUDED.warning_count,
          termination_reason = EXCLUDED.termination_reason,
          violations = EXCLUDED.violations,
          proctoring_status = EXCLUDED.proctoring_status,
          completed_at = EXCLUDED.completed_at,
          updated_at = NOW()
        RETURNING *;
      `;

      const values = [
        id,
        linkCode,
        candidateName,
        candidateEmail,
        candidatePhone,
        role,
        company,
        status,
        JSON.stringify(systemCheckStatus),
        overallScore,
        techDepthScore,
        clarityScore,
        recommendation,
        elapsedSeconds,
        JSON.stringify(transcripts),
        JSON.stringify(evaluationBreakdown),
        warning_count,
        termination_reason,
        JSON.stringify(violations),
        proctoring_status,
        (status === "Completed" || status === "Meeting Terminated") ? new Date() : null
      ];

      const res = await p.query(query, values);
      if (res.rows.length > 0) {
        return this._mapRow(res.rows[0]);
      }
    } catch (err) {
      console.warn("PostgreSQL candidate_portal_sessions upsert error:", err.message);
    }

    return {
      id,
      linkCode,
      candidateName,
      candidateEmail,
      candidatePhone,
      role,
      company,
      status,
      systemCheckStatus,
      overallScore,
      techDepthScore,
      clarityScore,
      recommendation,
      elapsedSeconds,
      transcripts,
      evaluationBreakdown,
      warning_count,
      warningCount: warning_count,
      termination_reason,
      terminationReason: termination_reason,
      violations,
      proctoring_status,
      proctoringStatus: proctoring_status,
      completedAt: (status === "Completed" || status === "Meeting Terminated") ? new Date().toISOString() : null,
      updatedAt: new Date().toISOString()
    };
  }

  _mapRow(row) {
    if (!row) return null;
    return {
      id: row.id,
      linkCode: row.link_code,
      candidateName: row.candidate_name,
      candidateEmail: row.candidate_email,
      candidatePhone: row.candidate_phone,
      role: row.role,
      company: row.company,
      status: row.status,
      systemCheckStatus: typeof row.system_check_status === "string" ? JSON.parse(row.system_check_status) : row.system_check_status,
      overallScore: row.overall_score,
      techDepthScore: row.tech_depth_score,
      clarityScore: row.clarity_score,
      recommendation: row.recommendation,
      elapsedSeconds: row.elapsed_seconds,
      transcripts: typeof row.transcripts === "string" ? JSON.parse(row.transcripts) : row.transcripts,
      evaluationBreakdown: typeof row.evaluation_breakdown === "string" ? JSON.parse(row.evaluation_breakdown) : row.evaluation_breakdown,
      warning_count: Number(row.warning_count || 0),
      warningCount: Number(row.warning_count || 0),
      termination_reason: row.termination_reason || null,
      terminationReason: row.termination_reason || null,
      violations: typeof row.violations === "string" ? JSON.parse(row.violations) : (row.violations || []),
      proctoring_status: row.proctoring_status || "Clear",
      proctoringStatus: row.proctoring_status || "Clear",
      startedAt: row.started_at,
      completedAt: row.completed_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }
}

module.exports = new CandidateSessionsDatabase();
