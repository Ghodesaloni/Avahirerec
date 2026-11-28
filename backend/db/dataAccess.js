/**
 * AvaHire Centralized PostgreSQL Data-Access Module
 * Replaces all JSON file storage with direct, high-performance PostgreSQL operations.
 */

const { getPool, query } = require("./postgres");

// -------------------------------------------------------------
// 1. CANDIDATES
// -------------------------------------------------------------

async function getCandidates(filters = {}) {
  const p = getPool();
  let sql = "SELECT * FROM public.candidates";
  const params = [];
  const conditions = [];

  const userId = filters.userId || (filters.user && filters.user.id);
  const userEmail = (filters.userEmail || (filters.user && filters.user.email) || (typeof filters.user === "string" ? filters.user : "") || "").toLowerCase().trim();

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

  if (filters.role && filters.role !== "All") {
    params.push(filters.role.toLowerCase());
    conditions.push(`LOWER(role) = $${params.length}`);
  }

  if (filters.search) {
    params.push(`%${filters.search.toLowerCase()}%`);
    const idx = params.length;
    conditions.push(`(LOWER(name) LIKE $${idx} OR LOWER(email) LIKE $${idx} OR LOWER(role) LIKE $${idx})`);
  }

  if (conditions.length > 0) {
    sql += " WHERE " + conditions.join(" AND ");
  }
  sql += " ORDER BY created_at DESC";

  const res = await p.query(sql, params);
  return (res.rows || []).map(mapCandidateRow);
}

async function getCandidateById(id) {
  if (!id) return null;
  const p = getPool();
  const res = await p.query("SELECT * FROM public.candidates WHERE id = $1 LIMIT 1", [String(id)]);
  if (res.rows.length === 0) return null;
  return mapCandidateRow(res.rows[0]);
}

async function saveCandidate(cand) {
  if (!cand || !cand.id) {
    throw new Error("Candidate must contain a valid id");
  }
  const p = getPool();
  const sql = `
    INSERT INTO public.candidates (
      id, name, email, phone, role, avatar, interview_date, timestamp,
      duration, mode, score, status, notes, summary_points, recommendation,
      transcript, evaluation_breakdown, created_by, user_email,
      question_evaluations, termination_reason, audio_url, audio_path,
      selection_date, selection_timestamp, transcript_path, transcript_url,
      department, recording_status, job_id, user_id, extra_data, created_at, updated_at
    ) VALUES (
      $1, $2, $3, $4, $5, $6, $7, $8,
      $9, $10, $11, $12, $13, $14, $15,
      $16, $17, $18, $19,
      $20, $21, $22, $23,
      $24, $25, $26, $27,
      $28, $29, $30, $31, $32, COALESCE($33, NOW()), NOW()
    )
    ON CONFLICT (id) DO UPDATE SET
      name = EXCLUDED.name,
      email = EXCLUDED.email,
      phone = EXCLUDED.phone,
      role = EXCLUDED.role,
      avatar = EXCLUDED.avatar,
      interview_date = EXCLUDED.interview_date,
      timestamp = EXCLUDED.timestamp,
      duration = EXCLUDED.duration,
      mode = EXCLUDED.mode,
      score = EXCLUDED.score,
      status = EXCLUDED.status,
      notes = EXCLUDED.notes,
      summary_points = EXCLUDED.summary_points,
      recommendation = EXCLUDED.recommendation,
      transcript = EXCLUDED.transcript,
      evaluation_breakdown = EXCLUDED.evaluation_breakdown,
      created_by = EXCLUDED.created_by,
      user_email = EXCLUDED.user_email,
      question_evaluations = EXCLUDED.question_evaluations,
      termination_reason = EXCLUDED.termination_reason,
      audio_url = EXCLUDED.audio_url,
      audio_path = EXCLUDED.audio_path,
      selection_date = EXCLUDED.selection_date,
      selection_timestamp = EXCLUDED.selection_timestamp,
      transcript_path = EXCLUDED.transcript_path,
      transcript_url = EXCLUDED.transcript_url,
      department = EXCLUDED.department,
      recording_status = EXCLUDED.recording_status,
      job_id = EXCLUDED.job_id,
      user_id = EXCLUDED.user_id,
      extra_data = EXCLUDED.extra_data,
      updated_at = NOW()
    RETURNING *;
  `;

  const values = [
    String(cand.id),
    cand.name || "Candidate",
    (cand.email || "").toLowerCase().trim(),
    cand.phone || "",
    cand.role || "Candidate",
    cand.avatar || "",
    cand.interviewDate || cand.interview_date || "",
    cand.timestamp || "",
    cand.duration || "",
    cand.mode || "AI Interview",
    cand.score !== undefined ? Number(cand.score) : null,
    cand.status || "Pending",
    cand.notes || "",
    JSON.stringify(cand.summaryPoints || cand.summary_points || []),
    cand.recommendation || "",
    JSON.stringify(cand.transcript || cand.transcripts || []),
    JSON.stringify(cand.evaluationBreakdown || cand.evaluation_breakdown || []),
    cand.createdBy || cand.created_by || "",
    (cand.userEmail || cand.user_email || "").toLowerCase().trim(),
    JSON.stringify(cand.questionEvaluations || cand.question_evaluations || cand.qaEvaluations || []),
    cand.terminationReason || cand.termination_reason || "",
    cand.audioUrl || cand.audio_url || "",
    cand.audioPath || cand.audio_path || "",
    cand.selectionDate || cand.selection_date || "",
    cand.selectionTimestamp || cand.selection_timestamp || "",
    cand.transcriptPath || cand.transcript_path || "",
    cand.transcriptUrl || cand.transcript_url || "",
    cand.department || "",
    cand.recordingStatus || cand.recording_status || "Completed",
    cand.jobId || cand.job_id || null,
    cand.userId !== undefined ? Number(cand.userId) : (cand.user_id !== undefined ? Number(cand.user_id) : null),
    JSON.stringify(cand.extraData || cand.extra_data || {}),
    cand.createdAt || cand.created_at || new Date()
  ];

  const res = await p.query(sql, values);
  return mapCandidateRow(res.rows[0]);
}

async function deleteCandidate(id) {
  if (!id) return false;
  const p = getPool();
  const res = await p.query("DELETE FROM public.candidates WHERE id = $1", [String(id)]);
  return (res.rowCount || 0) > 0;
}

function mapCandidateRow(r) {
  if (!r) return null;
  return {
    id: r.id,
    name: r.name,
    email: r.email,
    phone: r.phone,
    role: r.role,
    avatar: r.avatar,
    interviewDate: r.interview_date,
    interview_date: r.interview_date,
    timestamp: r.timestamp,
    duration: r.duration,
    mode: r.mode,
    score: r.score !== null ? Number(r.score) : null,
    total_score: r.score !== null ? Number(r.score) : null,
    status: r.status,
    notes: r.notes,
    summaryPoints: r.summary_points || [],
    summary_points: r.summary_points || [],
    recommendation: r.recommendation,
    transcript: r.transcript || [],
    transcripts: r.transcript || [],
    evaluationBreakdown: r.evaluation_breakdown || [],
    evaluation_breakdown: r.evaluation_breakdown || [],
    createdBy: r.created_by,
    created_by: r.created_by,
    userEmail: r.user_email,
    user_email: r.user_email,
    questionEvaluations: r.question_evaluations || [],
    question_evaluations: r.question_evaluations || [],
    qaEvaluations: r.question_evaluations || [],
    terminationReason: r.termination_reason,
    termination_reason: r.termination_reason,
    audioUrl: r.audio_url,
    audio_url: r.audio_url,
    audioPath: r.audio_path,
    audio_path: r.audio_path,
    selectionDate: r.selection_date,
    selection_date: r.selection_date,
    selectionTimestamp: r.selection_timestamp,
    selection_timestamp: r.selection_timestamp,
    transcriptPath: r.transcript_path,
    transcript_path: r.transcript_path,
    transcriptUrl: r.transcript_url,
    transcript_url: r.transcript_url,
    department: r.department,
    recordingStatus: r.recording_status,
    recording_status: r.recording_status,
    jobId: r.job_id,
    job_id: r.job_id,
    userId: r.user_id,
    user_id: r.user_id,
    extraData: r.extra_data || {},
    extra_data: r.extra_data || {},
    createdAt: r.created_at,
    created_at: r.created_at,
    updatedAt: r.updated_at,
    updated_at: r.updated_at
  };
}

// -------------------------------------------------------------
// 2. JOBS
// -------------------------------------------------------------

async function getJobs(filters = {}) {
  const p = getPool();
  let sql = "SELECT * FROM public.jobs";
  const params = [];
  const conditions = [];

  const userId = filters.userId || (filters.user && filters.user.id);
  const userEmail = (filters.userEmail || (filters.user && filters.user.email) || (typeof filters.user === "string" ? filters.user : "") || "").toLowerCase().trim();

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
    conditions.push(`(LOWER(title) LIKE $${idx} OR LOWER(dept) LIKE $${idx})`);
  }

  if (conditions.length > 0) {
    sql += " WHERE " + conditions.join(" AND ");
  }
  sql += " ORDER BY created_at DESC";

  const res = await p.query(sql, params);
  return (res.rows || []).map(mapJobRow);
}

async function getJobById(id) {
  if (!id) return null;
  const p = getPool();
  const res = await p.query("SELECT * FROM public.jobs WHERE id = $1 LIMIT 1", [String(id)]);
  if (res.rows.length === 0) return null;
  return mapJobRow(res.rows[0]);
}

async function saveJob(job) {
  if (!job || !job.id) {
    throw new Error("Job must contain a valid id");
  }
  const p = getPool();
  const sql = `
    INSERT INTO public.jobs (
      id, title, dept, job_level, reports_to, loc, is_remote_position,
      work_mode, type, exp_level, description, key_skills, candidates,
      status, created_by, user_email, posted, user_id, created_at, updated_at
    ) VALUES (
      $1, $2, $3, $4, $5, $6, $7,
      $8, $9, $10, $11, $12, $13,
      $14, $15, $16, $17, $18, COALESCE($19, NOW()), NOW()
    )
    ON CONFLICT (id) DO UPDATE SET
      title = EXCLUDED.title,
      dept = EXCLUDED.dept,
      job_level = EXCLUDED.job_level,
      reports_to = EXCLUDED.reports_to,
      loc = EXCLUDED.loc,
      is_remote_position = EXCLUDED.is_remote_position,
      work_mode = EXCLUDED.work_mode,
      type = EXCLUDED.type,
      exp_level = EXCLUDED.exp_level,
      description = EXCLUDED.description,
      key_skills = EXCLUDED.key_skills,
      candidates = EXCLUDED.candidates,
      status = EXCLUDED.status,
      created_by = EXCLUDED.created_by,
      user_email = EXCLUDED.user_email,
      posted = EXCLUDED.posted,
      user_id = EXCLUDED.user_id,
      updated_at = NOW()
    RETURNING *;
  `;

  const values = [
    String(job.id),
    job.title || "Job Title",
    job.dept || job.department || "Engineering",
    job.jobLevel || job.job_level || "Mid-Level",
    job.reportsTo || job.reports_to || "",
    job.loc || job.location || "Remote",
    Boolean(job.isRemotePosition || job.is_remote_position),
    job.workMode || job.work_mode || "Remote",
    job.type || "Full-Time",
    job.expLevel || job.exp_level || "2-4 years",
    job.description || "",
    JSON.stringify(job.keySkills || job.key_skills || []),
    Number(job.candidates || 0),
    job.status || "Active",
    job.createdBy || job.created_by || "Admin",
    (job.userEmail || job.user_email || "").toLowerCase().trim(),
    job.posted || new Date().toISOString(),
    job.userId !== undefined ? Number(job.userId) : (job.user_id !== undefined ? Number(job.user_id) : null),
    job.createdAt || job.created_at || new Date()
  ];

  const res = await p.query(sql, values);
  return mapJobRow(res.rows[0]);
}

async function deleteJob(id) {
  if (!id) return false;
  const p = getPool();
  const res = await p.query("DELETE FROM public.jobs WHERE id = $1", [String(id)]);
  return (res.rowCount || 0) > 0;
}

function mapJobRow(r) {
  if (!r) return null;
  return {
    id: r.id,
    title: r.title,
    dept: r.dept,
    department: r.dept,
    jobLevel: r.job_level,
    job_level: r.job_level,
    reportsTo: r.reports_to,
    reports_to: r.reports_to,
    loc: r.loc,
    location: r.loc,
    isRemotePosition: r.is_remote_position,
    is_remote_position: r.is_remote_position,
    workMode: r.work_mode,
    work_mode: r.work_mode,
    type: r.type,
    expLevel: r.exp_level,
    exp_level: r.exp_level,
    description: r.description,
    keySkills: r.key_skills || [],
    key_skills: r.key_skills || [],
    candidates: Number(r.candidates || 0),
    status: r.status,
    createdBy: r.created_by,
    created_by: r.created_by,
    userEmail: r.user_email,
    user_email: r.user_email,
    posted: r.posted,
    userId: r.user_id,
    user_id: r.user_id,
    createdAt: r.created_at,
    created_at: r.created_at,
    updatedAt: r.updated_at,
    updated_at: r.updated_at
  };
}

// -------------------------------------------------------------
// 3. INTERVIEWS
// -------------------------------------------------------------

async function getInterviews(filters = {}) {
  const p = getPool();
  let sql = "SELECT * FROM public.interviews";
  const params = [];
  const conditions = [];

  const userId = filters.userId || (filters.user && filters.user.id);
  const userEmail = (filters.userEmail || (filters.user && filters.user.email) || (typeof filters.user === "string" ? filters.user : "") || "").toLowerCase().trim();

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
    conditions.push(`(LOWER(name) LIKE $${idx} OR LOWER(role) LIKE $${idx} OR LOWER(company) LIKE $${idx})`);
  }

  if (conditions.length > 0) {
    sql += " WHERE " + conditions.join(" AND ");
  }
  sql += " ORDER BY created_at DESC";

  const res = await p.query(sql, params);
  return (res.rows || []).map(mapInterviewRow);
}

async function getInterviewById(id) {
  if (!id) return null;
  const p = getPool();
  const res = await p.query("SELECT * FROM public.interviews WHERE id = $1 LIMIT 1", [String(id)]);
  if (res.rows.length === 0) return null;
  return mapInterviewRow(res.rows[0]);
}

async function saveInterview(iv) {
  if (!iv || !iv.id) {
    throw new Error("Interview must contain a valid id");
  }
  const p = getPool();
  const sql = `
    INSERT INTO public.interviews (
      id, candidate_id, name, email, avatar, role, company, date, day_of_week,
      time, time_zone, duration, duration_mins, link_code, status, expiry,
      expiry_time, is_expired, score, created_by, user_email, termination_reason,
      metadata, user_id, created_at, updated_at
    ) VALUES (
      $1, $2, $3, $4, $5, $6, $7, $8, $9,
      $10, $11, $12, $13, $14, $15, $16,
      $17, $18, $19, $20, $21, $22,
      $23, $24, COALESCE($25, NOW()), NOW()
    )
    ON CONFLICT (id) DO UPDATE SET
      candidate_id = EXCLUDED.candidate_id,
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
      expiry = EXCLUDED.expiry,
      expiry_time = EXCLUDED.expiry_time,
      is_expired = EXCLUDED.is_expired,
      score = EXCLUDED.score,
      created_by = EXCLUDED.created_by,
      user_email = EXCLUDED.user_email,
      termination_reason = EXCLUDED.termination_reason,
      metadata = EXCLUDED.metadata,
      user_id = EXCLUDED.user_id,
      updated_at = NOW()
    RETURNING *;
  `;

  const values = [
    String(iv.id),
    iv.candidateId || iv.candidate_id || null,
    iv.name || "Interview",
    (iv.email || "").toLowerCase().trim(),
    iv.avatar || "",
    iv.role || "",
    iv.company || "",
    iv.date || "",
    iv.dayOfWeek || iv.day_of_week || "",
    iv.time || "",
    iv.timeZone || iv.time_zone || "Asia/Kolkata",
    iv.duration || "30m",
    iv.durationMins || iv.duration_mins || 30,
    iv.linkCode || iv.link_code || "",
    iv.status || "Scheduled",
    iv.expiry || "",
    iv.expiryTime || iv.expiry_time || "",
    Boolean(iv.isExpired || iv.is_expired),
    iv.score !== undefined ? Number(iv.score) : null,
    iv.createdBy || iv.created_by || "",
    (iv.userEmail || iv.user_email || "").toLowerCase().trim(),
    iv.terminationReason || iv.termination_reason || "",
    JSON.stringify(iv.metadata || {}),
    iv.userId !== undefined ? Number(iv.userId) : (iv.user_id !== undefined ? Number(iv.user_id) : null),
    iv.createdAt || iv.created_at || new Date()
  ];

  const res = await p.query(sql, values);
  return mapInterviewRow(res.rows[0]);
}

async function deleteInterview(id) {
  if (!id) return false;
  const p = getPool();
  const res = await p.query("DELETE FROM public.interviews WHERE id = $1", [String(id)]);
  return (res.rowCount || 0) > 0;
}

function mapInterviewRow(r) {
  if (!r) return null;
  return {
    id: r.id,
    candidateId: r.candidate_id,
    candidate_id: r.candidate_id,
    name: r.name,
    email: r.email,
    avatar: r.avatar,
    role: r.role,
    company: r.company,
    date: r.date,
    dayOfWeek: r.day_of_week,
    day_of_week: r.day_of_week,
    time: r.time,
    timeZone: r.time_zone,
    time_zone: r.time_zone,
    duration: r.duration,
    durationMins: r.duration_mins,
    duration_mins: r.duration_mins,
    linkCode: r.link_code,
    link_code: r.link_code,
    status: r.status,
    expiry: r.expiry,
    expiryTime: r.expiry_time,
    expiry_time: r.expiry_time,
    isExpired: r.is_expired,
    is_expired: r.is_expired,
    score: r.score !== null ? Number(r.score) : null,
    createdBy: r.created_by,
    created_by: r.created_by,
    userEmail: r.user_email,
    user_email: r.user_email,
    terminationReason: r.termination_reason,
    termination_reason: r.termination_reason,
    metadata: r.metadata || {},
    userId: r.user_id,
    user_id: r.user_id,
    createdAt: r.created_at,
    created_at: r.created_at,
    updatedAt: r.updated_at,
    updated_at: r.updated_at
  };
}

// -------------------------------------------------------------
// 4. RESUMES
// -------------------------------------------------------------

async function getResumes(filters = {}) {
  const p = getPool();
  let sql = "SELECT * FROM public.resumes";
  const params = [];
  const conditions = [];

  const userId = filters.userId || (filters.user && filters.user.id);
  const userEmail = (filters.userEmail || (filters.user && filters.user.email) || (typeof filters.user === "string" ? filters.user : "") || "").toLowerCase().trim();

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
    conditions.push(`(LOWER(name) LIKE $${idx} OR LOWER(role) LIKE $${idx} OR LOWER(email) LIKE $${idx})`);
  }

  if (conditions.length > 0) {
    sql += " WHERE " + conditions.join(" AND ");
  }
  sql += " ORDER BY created_at DESC";

  const res = await p.query(sql, params);
  return (res.rows || []).map(mapResumeRow);
}

async function getResumeById(id) {
  if (!id) return null;
  const p = getPool();
  const res = await p.query("SELECT * FROM public.resumes WHERE id = $1 LIMIT 1", [String(id)]);
  if (res.rows.length === 0) return null;
  return mapResumeRow(res.rows[0]);
}

async function saveResume(r) {
  if (!r || !r.id) {
    throw new Error("Resume must contain a valid id");
  }
  const p = getPool();
  const sql = `
    INSERT INTO public.resumes (
      id, candidate_id, name, email, phone, role, target_job_id, target_job_title,
      field, domain, score, status, skills, matched_skills, missing_skills,
      experience, exp_years, education, summary, key_points, raw_text,
      resume_file_name, file_url, created_by, user_email, location,
      ats_score, match_score, skills_match_pct, secondary_domains, all_skills,
      experience_entries, education_entries, missing_required_skills,
      missing_preferred_skills, breakdown, ai_analysis, resume_data, user_id,
      created_at, updated_at
    ) VALUES (
      $1, $2, $3, $4, $5, $6, $7, $8,
      $9, $10, $11, $12, $13, $14, $15,
      $16, $17, $18, $19, $20, $21,
      $22, $23, $24, $25, $26,
      $27, $28, $29, $30, $31,
      $32, $33, $34,
      $35, $36, $37, $38, $39,
      COALESCE($40, NOW()), NOW()
    )
    ON CONFLICT (id) DO UPDATE SET
      name = EXCLUDED.name,
      email = EXCLUDED.email,
      phone = EXCLUDED.phone,
      role = EXCLUDED.role,
      target_job_id = EXCLUDED.target_job_id,
      target_job_title = EXCLUDED.target_job_title,
      field = EXCLUDED.field,
      domain = EXCLUDED.domain,
      score = EXCLUDED.score,
      status = EXCLUDED.status,
      skills = EXCLUDED.skills,
      matched_skills = EXCLUDED.matched_skills,
      missing_skills = EXCLUDED.missing_skills,
      experience = EXCLUDED.experience,
      exp_years = EXCLUDED.exp_years,
      education = EXCLUDED.education,
      summary = EXCLUDED.summary,
      key_points = EXCLUDED.key_points,
      raw_text = EXCLUDED.raw_text,
      resume_file_name = EXCLUDED.resume_file_name,
      file_url = EXCLUDED.file_url,
      location = EXCLUDED.location,
      ats_score = EXCLUDED.ats_score,
      match_score = EXCLUDED.match_score,
      skills_match_pct = EXCLUDED.skills_match_pct,
      secondary_domains = EXCLUDED.secondary_domains,
      all_skills = EXCLUDED.all_skills,
      experience_entries = EXCLUDED.experience_entries,
      education_entries = EXCLUDED.education_entries,
      missing_required_skills = EXCLUDED.missing_required_skills,
      missing_preferred_skills = EXCLUDED.missing_preferred_skills,
      breakdown = EXCLUDED.breakdown,
      ai_analysis = EXCLUDED.ai_analysis,
      resume_data = EXCLUDED.resume_data,
      user_id = EXCLUDED.user_id,
      updated_at = NOW()
    RETURNING *;
  `;

  const values = [
    String(r.id),
    r.candidateId || r.candidate_id || null,
    r.name || "Resume",
    (r.email || "").toLowerCase().trim(),
    r.phone || "",
    r.role || "",
    r.targetJobId || r.target_job_id || null,
    r.targetJobTitle || r.target_job_title || "",
    r.field || "",
    r.domain || "",
    r.score !== undefined ? Number(r.score) : null,
    r.status || "Parsed",
    JSON.stringify(r.skills || []),
    JSON.stringify(r.matchedSkills || r.matched_skills || []),
    JSON.stringify(r.missingSkills || r.missing_skills || []),
    r.experience || "",
    r.expYears !== undefined ? Number(r.expYears) : (r.exp_years !== undefined ? Number(r.exp_years) : 0),
    r.education || "",
    r.summary || "",
    JSON.stringify(r.keyPoints || r.key_points || []),
    r.rawText || r.raw_text || "",
    r.resumeFileName || r.resume_file_name || "",
    r.fileUrl || r.file_url || "",
    r.createdBy || r.created_by || "",
    (r.userEmail || r.user_email || "").toLowerCase().trim(),
    r.location || "",
    r.atsScore !== undefined ? Number(r.atsScore) : (r.ats_score !== undefined ? Number(r.ats_score) : null),
    r.matchScore !== undefined ? Number(r.matchScore) : (r.match_score !== undefined ? Number(r.match_score) : null),
    r.skillsMatchPct !== undefined ? Number(r.skillsMatchPct) : (r.skills_match_pct !== undefined ? Number(r.skills_match_pct) : null),
    JSON.stringify(r.secondaryDomains || r.secondary_domains || []),
    JSON.stringify(r.allSkills || r.all_skills || []),
    JSON.stringify(r.experienceEntries || r.experience_entries || []),
    JSON.stringify(r.educationEntries || r.education_entries || []),
    JSON.stringify(r.missingRequiredSkills || r.missing_required_skills || []),
    JSON.stringify(r.missingPreferredSkills || r.missing_preferred_skills || []),
    JSON.stringify(r.breakdown || {}),
    JSON.stringify(r.aiAnalysis || r.ai_analysis || {}),
    JSON.stringify(r.resumeData || r.resume_data || {}),
    r.userId !== undefined ? Number(r.userId) : (r.user_id !== undefined ? Number(r.user_id) : null),
    r.createdAt || r.created_at || new Date()
  ];

  const res = await p.query(sql, values);
  return mapResumeRow(res.rows[0]);
}

async function deleteResume(id) {
  if (!id) return false;
  const p = getPool();
  const res = await p.query("DELETE FROM public.resumes WHERE id = $1", [String(id)]);
  return (res.rowCount || 0) > 0;
}

function mapResumeRow(r) {
  if (!r) return null;
  return {
    id: r.id,
    candidateId: r.candidate_id,
    candidate_id: r.candidate_id,
    name: r.name,
    email: r.email,
    phone: r.phone,
    role: r.role,
    targetJobId: r.target_job_id,
    target_job_id: r.target_job_id,
    targetJobTitle: r.target_job_title,
    target_job_title: r.target_job_title,
    field: r.field,
    domain: r.domain,
    score: r.score !== null ? Number(r.score) : null,
    status: r.status,
    skills: r.skills || [],
    matchedSkills: r.matched_skills || [],
    matched_skills: r.matched_skills || [],
    missingSkills: r.missing_skills || [],
    missing_skills: r.missing_skills || [],
    experience: r.experience,
    expYears: r.exp_years !== null ? Number(r.exp_years) : 0,
    exp_years: r.exp_years !== null ? Number(r.exp_years) : 0,
    education: r.education,
    summary: r.summary,
    keyPoints: r.key_points || [],
    key_points: r.key_points || [],
    rawText: r.raw_text,
    raw_text: r.raw_text,
    resumeFileName: r.resume_file_name,
    resume_file_name: r.resume_file_name,
    fileUrl: r.file_url,
    file_url: r.file_url,
    createdBy: r.created_by,
    created_by: r.created_by,
    userEmail: r.user_email,
    user_email: r.user_email,
    location: r.location,
    atsScore: r.ats_score !== null ? Number(r.ats_score) : null,
    ats_score: r.ats_score !== null ? Number(r.ats_score) : null,
    matchScore: r.match_score !== null ? Number(r.match_score) : null,
    match_score: r.match_score !== null ? Number(r.match_score) : null,
    skillsMatchPct: r.skills_match_pct !== null ? Number(r.skills_match_pct) : null,
    skills_match_pct: r.skills_match_pct !== null ? Number(r.skills_match_pct) : null,
    secondaryDomains: r.secondary_domains || [],
    secondary_domains: r.secondary_domains || [],
    allSkills: r.all_skills || [],
    all_skills: r.all_skills || [],
    experienceEntries: r.experience_entries || [],
    experience_entries: r.experience_entries || [],
    educationEntries: r.education_entries || [],
    education_entries: r.education_entries || [],
    missingRequiredSkills: r.missing_required_skills || [],
    missing_required_skills: r.missing_required_skills || [],
    missingPreferredSkills: r.missing_preferred_skills || [],
    missing_preferred_skills: r.missing_preferred_skills || [],
    breakdown: r.breakdown || {},
    aiAnalysis: r.ai_analysis || {},
    ai_analysis: r.ai_analysis || {},
    resumeData: r.resume_data || {},
    resume_data: r.resume_data || {},
    userId: r.user_id,
    user_id: r.user_id,
    createdAt: r.created_at,
    created_at: r.created_at,
    updatedAt: r.updated_at,
    updated_at: r.updated_at
  };
}

// -------------------------------------------------------------
// 5. CANDIDATE PORTAL SESSIONS & PROCTORING
// -------------------------------------------------------------

async function getCandidateSessions(filters = {}) {
  const p = getPool();
  let sql = "SELECT * FROM public.candidate_portal_sessions";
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
    sql += " WHERE " + conditions.join(" AND ");
  }
  sql += " ORDER BY created_at DESC";

  const res = await p.query(sql, params);
  return (res.rows || []).map(mapSessionRow);
}

async function getSessionById(id) {
  if (!id) return null;
  const p = getPool();
  const res = await p.query(
    "SELECT * FROM public.candidate_portal_sessions WHERE id = $1 OR link_code = $1 LIMIT 1",
    [String(id)]
  );
  if (res.rows.length === 0) return null;
  return mapSessionRow(res.rows[0]);
}

async function getSessionByLinkCode(linkCode) {
  if (!linkCode) return null;
  const p = getPool();
  const res = await p.query(
    "SELECT * FROM public.candidate_portal_sessions WHERE LOWER(link_code) = LOWER($1) ORDER BY created_at DESC LIMIT 1",
    [linkCode.trim()]
  );
  if (res.rows.length === 0) return null;
  return mapSessionRow(res.rows[0]);
}

async function saveCandidateSession(session) {
  if (!session || !session.id) {
    throw new Error("Session must contain a valid id");
  }
  const p = getPool();
  const sql = `
    INSERT INTO public.candidate_portal_sessions (
      id, link_code, candidate_name, candidate_email, candidate_phone,
      role, company, status, system_check_status, overall_score,
      tech_depth_score, clarity_score, recommendation, elapsed_seconds,
      transcripts, evaluation_breakdown, warning_count, termination_reason,
      violations, proctoring_status, session_data, created_at, updated_at
    ) VALUES (
      $1, $2, $3, $4, $5,
      $6, $7, $8, $9, $10,
      $11, $12, $13, $14,
      $15, $16, $17, $18,
      $19, $20, $21, COALESCE($22, NOW()), NOW()
    )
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
      session_data = EXCLUDED.session_data,
      updated_at = NOW()
    RETURNING *;
  `;

  const values = [
    String(session.id),
    session.linkCode || session.link_code || "",
    session.candidateName || session.candidate_name || session.name || "Candidate",
    (session.candidateEmail || session.candidate_email || session.email || "").toLowerCase().trim(),
    session.candidatePhone || session.candidate_phone || session.phone || "",
    session.role || "Software Engineer",
    session.company || "AvaHire Tech",
    session.status || "Active",
    session.systemCheckStatus || session.system_check_status || null,
    session.overallScore !== undefined ? Number(session.overallScore) : (session.score !== undefined ? Number(session.score) : null),
    session.techDepthScore || session.tech_depth_score || "9.2 / 10",
    session.clarityScore || session.clarity_score || "9.5 / 10",
    session.recommendation || "",
    Number(session.elapsedSeconds || session.elapsed_seconds || 0),
    JSON.stringify(session.transcripts || session.transcript || []),
    JSON.stringify(session.evaluationBreakdown || session.evaluation_breakdown || []),
    Number(session.warning_count || session.warningCount || 0),
    session.termination_reason || session.terminationReason || "",
    JSON.stringify(session.violations || []),
    session.proctoring_status || session.proctoringStatus || "Clear",
    JSON.stringify(session.session_data || session.sessionData || {}),
    session.createdAt || session.created_at || new Date()
  ];

  const res = await p.query(sql, values);
  return mapSessionRow(res.rows[0]);
}

async function deleteCandidateSession(id) {
  if (!id) return false;
  const p = getPool();
  const res = await p.query("DELETE FROM public.candidate_portal_sessions WHERE id = $1", [String(id)]);
  return (res.rowCount || 0) > 0;
}

function mapSessionRow(r) {
  if (!r) return null;
  return {
    id: r.id,
    linkCode: r.link_code,
    link_code: r.link_code,
    candidateName: r.candidate_name,
    candidate_name: r.candidate_name,
    candidateEmail: r.candidate_email,
    candidate_email: r.candidate_email,
    candidatePhone: r.candidate_phone,
    candidate_phone: r.candidate_phone,
    role: r.role,
    company: r.company,
    status: r.status,
    systemCheckStatus: r.system_check_status,
    system_check_status: r.system_check_status,
    overallScore: r.overall_score !== null ? Number(r.overall_score) : null,
    overall_score: r.overall_score !== null ? Number(r.overall_score) : null,
    techDepthScore: r.tech_depth_score,
    tech_depth_score: r.tech_depth_score,
    clarityScore: r.clarity_score,
    clarity_score: r.clarity_score,
    recommendation: r.recommendation,
    elapsedSeconds: r.elapsed_seconds,
    elapsed_seconds: r.elapsed_seconds,
    transcripts: r.transcripts || [],
    evaluationBreakdown: r.evaluation_breakdown || [],
    warning_count: r.warning_count,
    warningCount: r.warning_count,
    termination_reason: r.termination_reason,
    terminationReason: r.termination_reason,
    violations: r.violations || [],
    proctoring_status: r.proctoring_status,
    proctoringStatus: r.proctoring_status,
    sessionData: r.session_data || {},
    session_data: r.session_data || {},
    createdAt: r.created_at,
    created_at: r.created_at,
    updatedAt: r.updated_at,
    updated_at: r.updated_at
  };
}

async function getProctoringViolations(filters = {}) {
  const p = getPool();
  let sql = "SELECT * FROM public.proctoring_violations";
  const params = [];
  const conditions = [];

  if (filters.sessionId) {
    params.push(filters.sessionId);
    conditions.push(`session_id = $${params.length}`);
  }
  if (filters.linkCode) {
    const cleanLink = filters.linkCode.replace(/^interview_/, "").trim();
    params.push(cleanLink);
    conditions.push(`link_code = $${params.length}`);
  }
  if (filters.candidateEmail) {
    params.push(filters.candidateEmail.toLowerCase().trim());
    conditions.push(`LOWER(candidate_email) = $${params.length}`);
  }

  if (conditions.length > 0) {
    sql += " WHERE " + conditions.join(" AND ");
  }
  sql += " ORDER BY timestamp DESC";

  const res = await p.query(sql, params);
  return res.rows || [];
}

async function saveProctoringViolation(v) {
  const p = getPool();
  const cleanLink = (v.linkCode || v.link_code || "").replace(/^interview_/, "").trim();
  const cleanType = String(v.violationType || v.violation_type || "unknown_violation").toLowerCase().trim();
  const severity = v.severity || v.warningLevel || v.warning_level || "warning";
  const warningNumber = Number(v.warningNumber || v.warning_number || 0);

  const sql = `
    INSERT INTO public.proctoring_violations (
      session_id, link_code, candidate_email, candidate_name,
      violation_type, severity, warning_number, details, metadata, timestamp, created_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW(), NOW())
    RETURNING *;
  `;

  const values = [
    v.sessionId || v.session_id || "",
    cleanLink,
    (v.candidateEmail || v.candidate_email || "").toLowerCase().trim(),
    v.candidateName || v.candidate_name || "Candidate",
    cleanType,
    severity,
    warningNumber,
    v.details || `Anti-cheating event: ${cleanType}`,
    JSON.stringify(v.metadata || {})
  ];

  const res = await p.query(sql, values);
  return res.rows[0];
}

// -------------------------------------------------------------
// 6. NOTIFICATIONS
// -------------------------------------------------------------

async function getNotifications(filters = {}) {
  const p = getPool();
  let sql = "SELECT * FROM public.notifications";
  const params = [];
  const conditions = [];

  const userEmail = (filters.userEmail || (filters.user && filters.user.email) || (typeof filters.user === "string" ? filters.user : "") || "").toLowerCase().trim();
  if (userEmail) {
    params.push(userEmail);
    conditions.push(`LOWER(user_email) = $1`);
  }

  if (conditions.length > 0) {
    sql += " WHERE " + conditions.join(" AND ");
  }
  sql += " ORDER BY created_at DESC";

  const res = await p.query(sql, params);
  return res.rows || [];
}

async function saveNotification(n) {
  const id = n.id || `notif-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
  const p = getPool();
  const sql = `
    INSERT INTO public.notifications (
      id, user_email, title, message, type, category, event_key, link, unread, icon, icon_bg, metadata, created_at, updated_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, NOW(), NOW())
    ON CONFLICT (id) DO UPDATE SET
      title = EXCLUDED.title,
      message = EXCLUDED.message,
      unread = EXCLUDED.unread,
      updated_at = NOW()
    RETURNING *;
  `;

  const values = [
    String(id),
    (n.userEmail || n.user_email || "").toLowerCase().trim(),
    n.title || "Notification",
    n.message || "",
    n.type || "general",
    n.category || "general",
    n.eventKey || n.event_key || "",
    n.link || "",
    n.unread !== undefined ? Boolean(n.unread) : true,
    n.icon || "",
    n.iconBg || n.icon_bg || "",
    JSON.stringify(n.metadata || {})
  ];

  const res = await p.query(sql, values);
  return res.rows[0];
}

async function markNotificationRead(id) {
  if (!id) return false;
  const p = getPool();
  const res = await p.query("UPDATE public.notifications SET unread = false, updated_at = NOW() WHERE id = $1", [String(id)]);
  return (res.rowCount || 0) > 0;
}

// -------------------------------------------------------------
// 7. SETTINGS & CONFIGURATIONS
// -------------------------------------------------------------

async function getSettings(userEmail = null) {
  const p = getPool();
  const key = userEmail ? `settings:${userEmail.toLowerCase().trim()}` : "general";
  const res = await p.query("SELECT setting_data FROM public.app_settings WHERE setting_key = $1 LIMIT 1", [key]);
  if (res.rows.length > 0) {
    return res.rows[0].setting_data;
  }
  if (userEmail) {
    // Fallback to global general
    return getSettings(null);
  }
  return {};
}

async function saveSettings(userEmail, settingsData) {
  const p = getPool();
  const key = userEmail ? `settings:${userEmail.toLowerCase().trim()}` : "general";
  await p.query(`
    INSERT INTO public.app_settings (setting_key, setting_data, updated_at)
    VALUES ($1, $2, NOW())
    ON CONFLICT (setting_key) DO UPDATE SET setting_data = EXCLUDED.setting_data, updated_at = NOW();
  `, [key, JSON.stringify(settingsData || {})]);
  return true;
}

async function getInterviewSettings(userEmail = null) {
  const p = getPool();
  const key = userEmail ? `interview_settings:${userEmail.toLowerCase().trim()}` : "interview";
  const res = await p.query("SELECT setting_data FROM public.app_settings WHERE setting_key = $1 LIMIT 1", [key]);
  if (res.rows.length > 0) {
    return res.rows[0].setting_data;
  }
  if (userEmail) {
    return getInterviewSettings(null);
  }
  return {};
}

async function saveInterviewSettings(userEmail, settingsData) {
  const p = getPool();
  const key = userEmail ? `interview_settings:${userEmail.toLowerCase().trim()}` : "interview";
  await p.query(`
    INSERT INTO public.app_settings (setting_key, setting_data, updated_at)
    VALUES ($1, $2, NOW())
    ON CONFLICT (setting_key) DO UPDATE SET setting_data = EXCLUDED.setting_data, updated_at = NOW();
  `, [key, JSON.stringify(settingsData || {})]);
  return true;
}

async function getAwsConfig() {
  const p = getPool();
  const res = await p.query("SELECT setting_data FROM public.app_settings WHERE setting_key = 'aws_server_config' LIMIT 1");
  if (res.rows.length > 0) {
    return res.rows[0].setting_data;
  }
  return {};
}

async function saveAwsConfig(configData) {
  const p = getPool();
  await p.query(`
    INSERT INTO public.app_settings (setting_key, setting_data, updated_at)
    VALUES ('aws_server_config', $1, NOW())
    ON CONFLICT (setting_key) DO UPDATE SET setting_data = EXCLUDED.setting_data, updated_at = NOW();
  `, [JSON.stringify(configData || {})]);
  return true;
}

// -------------------------------------------------------------
// 8. EMAIL LOGS & TEMPLATES
// -------------------------------------------------------------

async function getAutomatedEmailLogs(filters = {}) {
  const p = getPool();
  let sql = "SELECT * FROM public.email_automated_logs";
  const params = [];
  const conditions = [];

  if (filters.recipientEmail) {
    params.push(filters.recipientEmail.toLowerCase().trim());
    conditions.push(`LOWER(recipient_email) = $${params.length}`);
  }
  if (filters.reminderType) {
    params.push(filters.reminderType);
    conditions.push(`reminder_type = $${params.length}`);
  }

  if (conditions.length > 0) {
    sql += " WHERE " + conditions.join(" AND ");
  }
  sql += " ORDER BY sent_at DESC";

  const res = await p.query(sql, params);
  return res.rows || [];
}

async function saveAutomatedEmailLog(l) {
  const id = l.id || `log-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
  const p = getPool();
  const sql = `
    INSERT INTO public.email_automated_logs (
      id, candidate_id, interview_id, recipient_email, recipient_name,
      reminder_type, status, sent_at, log_data, created_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())
    ON CONFLICT (id) DO UPDATE SET
      status = EXCLUDED.status,
      log_data = EXCLUDED.log_data
    RETURNING *;
  `;

  const values = [
    String(id),
    l.candidateId || l.candidate_id || null,
    l.interviewId || l.interview_id || null,
    (l.recipientEmail || l.recipient_email || l.email || "").toLowerCase().trim(),
    l.recipientName || l.recipient_name || l.name || "",
    l.reminderType || l.reminder_type || l.type || "reminder",
    l.status || "Sent",
    l.sentAt || l.sent_at ? new Date(l.sentAt || l.sent_at) : new Date(),
    JSON.stringify(l)
  ];

  const res = await p.query(sql, values);
  return res.rows[0];
}

async function getEmailTemplates() {
  const p = getPool();
  const res = await p.query("SELECT * FROM public.email_templates ORDER BY id ASC");
  return res.rows || [];
}

async function saveEmailTemplate(t) {
  const p = getPool();
  const sql = `
    INSERT INTO public.email_templates (template_key, name, subject, body, variables, category)
    VALUES ($1, $2, $3, $4, $5, $6)
    RETURNING *;
  `;
  const res = await p.query(sql, [
    t.key || t.template_key || "custom",
    t.name || "Template",
    t.subject || "",
    t.body || "",
    JSON.stringify(t.variables || []),
    t.category || "General"
  ]);
  return res.rows[0];
}

// -------------------------------------------------------------
// 9. DYNAMIC APP COLLECTIONS (Fallback for any custom object)
// -------------------------------------------------------------

async function getCollection(collectionName, defaultData = []) {
  const p = getPool();
  const res = await p.query("SELECT data FROM public.app_collections WHERE collection_name = $1 LIMIT 1", [collectionName]);
  if (res.rows.length > 0) {
    return res.rows[0].data;
  }
  return defaultData;
}

async function saveCollection(collectionName, data) {
  const p = getPool();
  await p.query(`
    INSERT INTO public.app_collections (collection_name, data, updated_at)
    VALUES ($1, $2, NOW())
    ON CONFLICT (collection_name) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW();
  `, [collectionName, JSON.stringify(data)]);
  return true;
}

module.exports = {
  // Candidates
  getCandidates,
  getCandidateById,
  saveCandidate,
  deleteCandidate,

  // Jobs
  getJobs,
  getJobById,
  saveJob,
  deleteJob,

  // Interviews
  getInterviews,
  getInterviewById,
  saveInterview,
  deleteInterview,

  // Resumes
  getResumes,
  getResumeById,
  saveResume,
  deleteResume,

  // Candidate Portal Sessions & Proctoring
  getCandidateSessions,
  getSessionById,
  getSessionByLinkCode,
  saveCandidateSession,
  deleteCandidateSession,
  getProctoringViolations,
  saveProctoringViolation,

  // Notifications
  getNotifications,
  saveNotification,
  markNotificationRead,

  // Settings & Config
  getSettings,
  saveSettings,
  getInterviewSettings,
  saveInterviewSettings,
  getAwsConfig,
  saveAwsConfig,

  // Email Logs & Templates
  getAutomatedEmailLogs,
  saveAutomatedEmailLog,
  getEmailTemplates,
  saveEmailTemplate,

  // Dynamic Collections
  getCollection,
  saveCollection
};
