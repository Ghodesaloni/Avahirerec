const { getPool } = require("./postgres");

function matchesUser(item, userRef) {
  if (!userRef || !item) return false;
  const targetId = typeof userRef === "object" ? (userRef.id || userRef.userId) : null;
  const targetEmail = (typeof userRef === "object" ? (userRef.email || userRef.userEmail) : userRef || "").toLowerCase().trim();

  const itemId = item.userId !== undefined ? Number(item.userId) : (item.user_id !== undefined ? Number(item.user_id) : null);
  if (targetId && itemId && Number(targetId) === itemId) {
    return true;
  }

  const createdBy = (item.createdBy || item.created_by || "").toLowerCase().trim();
  const userEmail = (item.userEmail || item.user_email || "").toLowerCase().trim();

  if (targetEmail && (createdBy === targetEmail || userEmail === targetEmail)) {
    return true;
  }

  return false;
}

class InterviewsDatabase {
  syncFromResume(resumeItem) {
    if (!resumeItem) return null;

    const candidateId = resumeItem.id;
    const cleanNum = candidateId.replace(/\D/g, "").slice(-3) || Math.floor(100 + Math.random() * 900);
    const linkCode = `ava${cleanNum}`;
    const id = `iv-${candidateId}`;
    const dateVal = resumeItem.uploadedDate || new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "long", year: "numeric" });

    const interviewData = {
      id,
      userId: resumeItem.userId || null,
      candidateId,
      resumeId: candidateId,
      name: resumeItem.name || "Candidate",
      email: resumeItem.email || "",
      phone: resumeItem.phone || "",
      avatar: resumeItem.avatar || "https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?auto=format&fit=crop&q=80&w=150",
      role: resumeItem.targetJobTitle || resumeItem.role || "Software Engineer",
      company: "AvaHire Technologies Pvt. Ltd.",
      date: dateVal,
      dayOfWeek: "Tuesday",
      time: "11:00 AM",
      timeZone: "IST",
      duration: "45 Minutes",
      durationMins: 45,
      linkCode,
      status: "Scheduled",
      expiry: "Not started",
      expiryTime: `${dateVal}, 11:00 AM`,
      isExpired: false,
      score: resumeItem.atsScore || resumeItem.matchScore || null,
      createdBy: resumeItem.createdBy || resumeItem.userEmail || "",
      userEmail: resumeItem.userEmail || resumeItem.createdBy || "",
      createdAt: new Date().toISOString()
    };

    try {
      const p = getPool();
      const query = `
        INSERT INTO public.interviews (
          id, candidate_id, name, email, avatar, role, company, date, day_of_week,
          time, time_zone, duration, duration_mins, link_code, status, expiry,
          expiry_time, is_expired, score, created_by, user_email, user_id, created_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, NOW())
        ON CONFLICT (id) DO UPDATE SET
          name = EXCLUDED.name,
          email = EXCLUDED.email,
          role = EXCLUDED.role,
          date = EXCLUDED.date,
          link_code = EXCLUDED.link_code,
          status = EXCLUDED.status,
          user_id = COALESCE(EXCLUDED.user_id, public.interviews.user_id),
          updated_at = NOW();
      `;
      p.query(query, [
        interviewData.id, interviewData.candidateId, interviewData.name, interviewData.email,
        interviewData.avatar, interviewData.role, interviewData.company, interviewData.date,
        interviewData.dayOfWeek, interviewData.time, interviewData.timeZone, interviewData.duration,
        interviewData.durationMins, interviewData.linkCode, interviewData.status, interviewData.expiry,
        interviewData.expiryTime, interviewData.isExpired, interviewData.score, interviewData.createdBy,
        interviewData.userEmail, interviewData.userId
      ]).catch(() => {});
    } catch (_) {}

    return interviewData;
  }

  removeForCandidate(candidateId, email) {
    const emailLower = email ? email.toLowerCase().trim() : null;
    try {
      const p = getPool();
      if (candidateId) {
        p.query("DELETE FROM public.interviews WHERE candidate_id = $1 OR id = $2", [candidateId, `iv-${candidateId}`]).catch(() => {});
      }
      if (emailLower) {
        p.query("DELETE FROM public.interviews WHERE LOWER(email) = $1", [emailLower]).catch(() => {});
      }
    } catch (_) {}
  }

  async getAll(filters = {}) {
    const userRef = filters.user || (filters.userId ? { id: filters.userId, email: filters.userEmail } : filters.userEmail);
    if (!userRef && !filters.allowAll) {
      return []; // Strict isolation: never return interviews without recruiter context
    }

    const userId = typeof userRef === "object" ? userRef.id : filters.userId;
    const userEmail = (typeof userRef === "object" ? userRef.email : filters.userEmail || userRef || "").toLowerCase().trim();

    // 1. Sync resumes from resumesDb scoped to this user
    let resumesList = [];
    try {
      const resumesDb = require("./resumesDb");
      resumesList = userRef ? await resumesDb.getAllAsync({ userId, userEmail }) : [];
    } catch (e) {
      resumesList = [];
    }

    const rejectedCandIds = new Set();
    const rejectedEmails = new Set();

    for (const r of resumesList) {
      const st = String(r.status || "").trim().toLowerCase();
      if (st === "rejected") {
        if (r.id) rejectedCandIds.add(r.id);
        if (r.email) rejectedEmails.add(r.email.toLowerCase().trim());
      }
    }

    const isDemoOrTest = (iv) => {
      if (!iv) return true;
      const cid = String(iv.candidateId || iv.resumeId || "").toLowerCase();
      const name = String(iv.name || "").toLowerCase().trim();
      const email = String(iv.email || "").toLowerCase().trim();
      if (cid.includes("cand-demo") || cid.includes("demo")) return true;
      if (name === "ananya sharma" || name === "rohan varma" || name === "priyanka patel") return true;
      if (name === "management tools" || name.includes("prachi jain")) return true;
      if (name === "srtyse" || name === "hjjiy" || name === "hello" || email === "hello@mail.com" || email === "awer@drtyg" || email === "sdfg@werr") return true;
      if (name === "candidate" && (!email || email.includes("example.com"))) return true;
      return false;
    };

    // 2. Fetch interviews from PostgreSQL
    try {
      const p = getPool();
      let query = "SELECT * FROM public.interviews";
      const params = [];
      const conditions = [];

      if (userId && userEmail) {
        params.push(userId, userEmail);
        conditions.push(`(user_id = $1 OR LOWER(created_by) = $2 OR LOWER(user_email) = $2)`);
      } else if (userId) {
        params.push(userId);
        conditions.push(`user_id = $1`);
      } else if (userEmail) {
        params.push(userEmail);
        conditions.push(`(LOWER(created_by) = $1 OR LOWER(user_email) = $1)`);
      }

      if (filters.status && filters.status !== "All") {
        params.push(filters.status.toLowerCase());
        conditions.push(`LOWER(status) = $${params.length}`);
      }

      if (filters.search) {
        params.push(`%${filters.search.toLowerCase()}%`);
        const idx = params.length;
        conditions.push(`(LOWER(name) LIKE $${idx} OR LOWER(role) LIKE $${idx} OR LOWER(email) LIKE $${idx} OR LOWER(link_code) LIKE $${idx})`);
      }

      if (conditions.length > 0) {
        query += " WHERE " + conditions.join(" AND ");
      }
      query += " ORDER BY created_at DESC";

      const res = await p.query(query, params);
      const rowsMapped = (res.rows || []).map(this._mapRow);
      return rowsMapped.filter(iv => {
        if (isDemoOrTest(iv)) return false;
        if (iv.candidateId && rejectedCandIds.has(iv.candidateId)) return false;
        if (iv.resumeId && rejectedCandIds.has(iv.resumeId)) return false;
        if (iv.email && rejectedEmails.has(iv.email.toLowerCase().trim())) return false;
        return true;
      });
    } catch (err) {
      console.warn("PostgreSQL interviews getAll error:", err.message);
      return [];
    }
  }

  async getById(id, userRef = null) {
    if (!id) return null;
    try {
      const p = getPool();
      const res = await p.query(
        "SELECT * FROM public.interviews WHERE id = $1 OR link_code = $1 LIMIT 1",
        [id]
      );
      if (res.rows && res.rows.length > 0) {
        const iv = this._mapRow(res.rows[0]);
        if (userRef && !matchesUser(iv, userRef)) {
          return null; // IDOR Protection
        }
        return iv;
      }
      return null;
    } catch (err) {
      console.warn("PostgreSQL interviews getById error:", err.message);
      return null;
    }
  }

  async getByLinkCode(linkCode) {
    if (!linkCode) return null;
    const cleaned = linkCode.toLowerCase().trim();

    try {
      const p = getPool();
      const res = await p.query(
        "SELECT * FROM public.interviews WHERE LOWER(link_code) = $1 OR id = $2 LIMIT 1",
        [cleaned, linkCode]
      );
      if (res.rows && res.rows.length > 0) {
        return this._mapRow(res.rows[0]);
      }
      return null;
    } catch (err) {
      console.warn("PostgreSQL interviews getByLinkCode error:", err.message);
      return null;
    }
  }

  async create(data) {
    const id = data.id || `iv-${Date.now()}`;
    const randomCode = Math.random().toString(36).substring(2, 8);
    const linkCode = data.linkCode || randomCode;

    const newInterview = {
      id,
      userId: data.userId ? Number(data.userId) : null,
      candidateId: data.candidateId || `cand-${Date.now()}`,
      resumeId: data.resumeId || data.candidateId || "",
      name: data.name || "Candidate",
      email: data.email || "",
      phone: data.phone || "",
      avatar: data.avatar || "",
      role: data.role || "Software Engineer",
      company: data.company || "AvaHire Technologies Pvt. Ltd.",
      date: data.date || new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "long", year: "numeric" }),
      dayOfWeek: data.dayOfWeek || "",
      time: data.time || "10:00 AM",
      timeZone: data.timeZone || "IST",
      duration: data.duration || "45 Minutes",
      durationMins: data.durationMins || 45,
      linkCode,
      status: data.status || "Scheduled",
      expiry: data.expiry || "04:59 Remaining",
      expiryTime: data.expiryTime || "",
      isExpired: Boolean(data.isExpired),
      score: data.score !== undefined ? data.score : null,
      createdBy: data.createdBy || data.userEmail || "",
      userEmail: data.userEmail || data.createdBy || "",
      createdAt: new Date().toISOString()
    };

    // Persist to PostgreSQL public.interviews with user_id
    try {
      const p = getPool();
      const query = `
        INSERT INTO public.interviews (
          id, candidate_id, name, email, avatar, role, company, date, day_of_week,
          time, time_zone, duration, duration_mins, link_code, status, expiry,
          expiry_time, is_expired, score, created_by, user_email, user_id, created_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, NOW())
        ON CONFLICT (id) DO UPDATE SET
          name = EXCLUDED.name,
          email = EXCLUDED.email,
          avatar = EXCLUDED.avatar,
          role = EXCLUDED.role,
          company = EXCLUDED.company,
          date = EXCLUDED.date,
          day_of_week = EXCLUDED.day_of_week,
          time = EXCLUDED.time,
          time_zone = EXCLUDED.time_zone,
          duration = EXCLUDED.duration,
          duration_mins = EXCLUDED.duration_mins,
          link_code = EXCLUDED.link_code,
          status = EXCLUDED.status,
          score = EXCLUDED.score,
          user_id = COALESCE(EXCLUDED.user_id, public.interviews.user_id),
          created_by = EXCLUDED.created_by,
          user_email = EXCLUDED.user_email
        RETURNING *;
      `;

      const values = [
        newInterview.id,
        newInterview.candidateId,
        newInterview.name,
        newInterview.email,
        newInterview.avatar,
        newInterview.role,
        newInterview.company,
        newInterview.date,
        newInterview.dayOfWeek,
        newInterview.time,
        newInterview.timeZone,
        newInterview.duration,
        newInterview.durationMins,
        newInterview.linkCode,
        newInterview.status,
        newInterview.expiry,
        newInterview.expiryTime,
        newInterview.isExpired,
        newInterview.score,
        newInterview.createdBy,
        newInterview.userEmail,
        newInterview.userId
      ];

      await p.query(query, values);
    } catch (err) {
      console.warn("PostgreSQL interview insert notice:", err.message);
    }

    return newInterview;
  }

  async update(id, updates, userRef = null) {
    const existing = await this.getById(id, userRef);
    if (!existing) {
      return null; // Not found or unauthorized
    }

    let updatedItem = { ...existing, ...updates, updatedAt: new Date().toISOString() };

    // Update PostgreSQL
    try {
      const p = getPool();
      const setClauses = [];
      const params = [];

      if (updates.name !== undefined) {
        params.push(updates.name);
        setClauses.push(`name = $${params.length}`);
      }
      if (updates.email !== undefined) {
        params.push(updates.email);
        setClauses.push(`email = $${params.length}`);
      }
      if (updates.role !== undefined) {
        params.push(updates.role);
        setClauses.push(`role = $${params.length}`);
      }
      if (updates.status !== undefined) {
        params.push(updates.status);
        setClauses.push(`status = $${params.length}`);
      }
      if (updates.score !== undefined) {
        params.push(updates.score);
        setClauses.push(`score = $${params.length}`);
      }
      if (updates.date !== undefined) {
        params.push(updates.date);
        setClauses.push(`date = $${params.length}`);
      }
      if (updates.time !== undefined) {
        params.push(updates.time);
        setClauses.push(`time = $${params.length}`);
      }
      if (updates.duration !== undefined) {
        params.push(updates.duration);
        setClauses.push(`duration = $${params.length}`);
      }
      if (updates.isExpired !== undefined) {
        params.push(Boolean(updates.isExpired));
        setClauses.push(`is_expired = $${params.length}`);
      }

      if (setClauses.length > 0) {
        params.push(id);
        const query = `UPDATE public.interviews SET ${setClauses.join(", ")}, updated_at = NOW() WHERE id = $${params.length} OR link_code = $${params.length} RETURNING *;`;
        const res = await p.query(query, params);
        if (res.rows && res.rows[0]) {
          return this._mapRow(res.rows[0]);
        }
      }
    } catch (err) {
      console.warn("PostgreSQL interview update notice:", err.message);
    }

    return updatedItem;
  }

  async delete(id, userRef = null) {
    const existing = await this.getById(id, userRef);
    if (!existing) {
      return false; // Not found or unauthorized
    }

    // Delete from PostgreSQL
    try {
      const p = getPool();
      await p.query("DELETE FROM public.interviews WHERE id = $1 OR link_code = $1", [id]);
      return true;
    } catch (err) {
      console.warn("PostgreSQL interview delete notice:", err.message);
      return false;
    }
  }

  _mapRow(row) {
    if (!row) return null;
    return {
      id: row.id,
      userId: row.user_id !== null && row.user_id !== undefined ? Number(row.user_id) : null,
      candidateId: row.candidate_id,
      resumeId: row.resume_id || row.candidate_id,
      name: row.name,
      email: row.email,
      phone: row.phone || "",
      avatar: row.avatar,
      role: row.role,
      company: row.company,
      date: row.date,
      dayOfWeek: row.day_of_week,
      time: row.time,
      timeZone: row.time_zone,
      duration: row.duration,
      durationMins: row.duration_mins,
      linkCode: row.link_code,
      status: row.status,
      expiry: row.expiry,
      expiryTime: row.expiry_time,
      isExpired: row.is_expired,
      score: row.score,
      createdBy: row.created_by,
      userEmail: row.user_email,
      createdAt: row.created_at
    };
  }
}

module.exports = new InterviewsDatabase();
