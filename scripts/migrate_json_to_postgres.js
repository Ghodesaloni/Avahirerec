const fs = require("fs");
const path = require("path");
const { getPool, initTables } = require("../backend/db/postgres");

const DATA_DIR = path.resolve(__dirname, "../backend/data");

function readJsonFile(filename, defaultValue = []) {
  try {
    const filePath = path.join(DATA_DIR, filename);
    if (!fs.existsSync(filePath)) return defaultValue;
    const raw = fs.readFileSync(filePath, "utf8").trim();
    if (!raw) return defaultValue;
    return JSON.parse(raw);
  } catch (err) {
    console.warn(`[Migration] Warning: Could not read ${filename}:`, err.message);
    return defaultValue;
  }
}

async function ensureSchemaExtensions(pool) {
  console.log("[Migration] 1. Ensuring PostgreSQL tables & JSONB columns exist...");

  // 1. Create email_automated_logs table if not exists
  await pool.query(`
    CREATE TABLE IF NOT EXISTS public.email_automated_logs (
      id VARCHAR(255) PRIMARY KEY,
      candidate_id VARCHAR(255),
      interview_id VARCHAR(255),
      recipient_email VARCHAR(255),
      recipient_name VARCHAR(255),
      reminder_type VARCHAR(100),
      status VARCHAR(50),
      sent_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      log_data JSONB DEFAULT '{}'::jsonb,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // 2. Add extra JSONB columns to existing tables if missing
  await pool.query(`
    ALTER TABLE public.candidates ADD COLUMN IF NOT EXISTS extra_data JSONB DEFAULT '{}'::jsonb;
    ALTER TABLE public.candidates ADD COLUMN IF NOT EXISTS evaluation_breakdown JSONB DEFAULT '[]'::jsonb;
    ALTER TABLE public.candidates ADD COLUMN IF NOT EXISTS summary_points JSONB DEFAULT '[]'::jsonb;
    ALTER TABLE public.candidates ADD COLUMN IF NOT EXISTS question_evaluations JSONB DEFAULT '[]'::jsonb;
    ALTER TABLE public.candidates ADD COLUMN IF NOT EXISTS transcript JSONB DEFAULT '[]'::jsonb;
    ALTER TABLE public.interviews ADD COLUMN IF NOT EXISTS metadata JSONB DEFAULT '{}'::jsonb;
    ALTER TABLE public.candidate_portal_sessions ADD COLUMN IF NOT EXISTS role VARCHAR(255);
    ALTER TABLE public.candidate_portal_sessions ADD COLUMN IF NOT EXISTS company VARCHAR(255);
    ALTER TABLE public.candidate_portal_sessions ADD COLUMN IF NOT EXISTS system_check_status VARCHAR(100);
    ALTER TABLE public.candidate_portal_sessions ADD COLUMN IF NOT EXISTS overall_score NUMERIC;
    ALTER TABLE public.candidate_portal_sessions ADD COLUMN IF NOT EXISTS tech_depth_score VARCHAR(100);
    ALTER TABLE public.candidate_portal_sessions ADD COLUMN IF NOT EXISTS clarity_score VARCHAR(100);
    ALTER TABLE public.candidate_portal_sessions ADD COLUMN IF NOT EXISTS recommendation TEXT;
    ALTER TABLE public.candidate_portal_sessions ADD COLUMN IF NOT EXISTS elapsed_seconds INTEGER DEFAULT 0;
    ALTER TABLE public.candidate_portal_sessions ADD COLUMN IF NOT EXISTS transcripts JSONB DEFAULT '[]'::jsonb;
    ALTER TABLE public.candidate_portal_sessions ADD COLUMN IF NOT EXISTS evaluation_breakdown JSONB DEFAULT '[]'::jsonb;
    ALTER TABLE public.candidate_portal_sessions ADD COLUMN IF NOT EXISTS warning_count INTEGER DEFAULT 0;
    ALTER TABLE public.candidate_portal_sessions ADD COLUMN IF NOT EXISTS termination_reason TEXT;
    ALTER TABLE public.candidate_portal_sessions ADD COLUMN IF NOT EXISTS violations JSONB DEFAULT '[]'::jsonb;
    ALTER TABLE public.candidate_portal_sessions ADD COLUMN IF NOT EXISTS proctoring_status VARCHAR(100) DEFAULT 'Clear';
    ALTER TABLE public.candidate_portal_sessions ADD COLUMN IF NOT EXISTS session_data JSONB DEFAULT '{}'::jsonb;
    ALTER TABLE public.email_templates ADD COLUMN IF NOT EXISTS variables JSONB DEFAULT '[]'::jsonb;
    ALTER TABLE public.email_templates ADD COLUMN IF NOT EXISTS category VARCHAR(100);
    ALTER TABLE public.proctoring_violations ADD COLUMN IF NOT EXISTS severity VARCHAR(50) DEFAULT 'warning';
    ALTER TABLE public.proctoring_violations ADD COLUMN IF NOT EXISTS warning_number INTEGER DEFAULT 0;
    ALTER TABLE public.proctoring_violations ADD COLUMN IF NOT EXISTS metadata JSONB DEFAULT '{}'::jsonb;
    ALTER TABLE public.resumes ADD COLUMN IF NOT EXISTS ai_analysis JSONB DEFAULT '{}'::jsonb;
    ALTER TABLE public.resumes ADD COLUMN IF NOT EXISTS resume_data JSONB DEFAULT '{}'::jsonb;
  `);

  console.log("✓ Schema extensions and JSONB columns verified.");
}

async function migrateUsers(pool) {
  console.log("\n[Migration] 2. Migrating Users...");
  const users = readJsonFile("users.json", []).concat(readJsonFile("postgres_users_mirror.json", []));
  const seen = new Set();
  let inserted = 0;

  for (const u of users) {
    const email = (u.email || "").toLowerCase().trim();
    if (!email || seen.has(email)) continue;
    seen.add(email);

    await pool.query(`
      INSERT INTO public.users (
        email, full_name, password_hash, company, website, designation, phone,
        is_verified, two_factor_enabled, two_factor_secret, backup_codes,
        preferences, interview_settings, avatar, location, department, bio,
        dob, gender, linkedin, company_size, industry, created_at, updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7,
        $8, $9, $10, $11,
        $12, $13, $14, $15, $16, $17,
        $18, $19, $20, $21, $22, COALESCE($23, NOW()), NOW()
      )
      ON CONFLICT (email) DO UPDATE SET
        full_name = EXCLUDED.full_name,
        company = COALESCE(EXCLUDED.company, public.users.company),
        password_hash = COALESCE(EXCLUDED.password_hash, public.users.password_hash),
        preferences = COALESCE(EXCLUDED.preferences, public.users.preferences),
        interview_settings = COALESCE(EXCLUDED.interview_settings, public.users.interview_settings),
        updated_at = NOW();
    `, [
      email,
      u.fullName || u.full_name || u.name || "User",
      u.passwordHash || u.password_hash || u.password || null,
      u.company || null,
      u.website || null,
      u.designation || null,
      u.phone || null,
      u.isVerified !== undefined ? Boolean(u.isVerified) : true,
      Boolean(u.twoFactorEnabled || u.two_factor_enabled),
      u.twoFactorSecret || u.two_factor_secret || null,
      JSON.stringify(u.backupCodes || u.backup_codes || []),
      JSON.stringify(u.preferences || {}),
      JSON.stringify(u.interviewSettings || u.interview_settings || {}),
      u.avatar || null,
      u.location || null,
      u.department || null,
      u.bio || null,
      u.dob || null,
      u.gender || null,
      u.linkedin || null,
      u.companySize || u.company_size || null,
      u.industry || null,
      u.createdAt || u.created_at || new Date()
    ]);
    inserted++;
  }
  console.log(`✓ Processed ${inserted} unique users.`);
}

async function migrateJobs(pool) {
  console.log("\n[Migration] 3. Migrating Jobs...");
  const jobs = readJsonFile("jobs.json", []);
  let inserted = 0;

  for (const j of jobs) {
    if (!j.id) continue;
    await pool.query(`
      INSERT INTO public.jobs (
        id, title, dept, job_level, reports_to, loc, is_remote_position,
        work_mode, type, exp_level, description, key_skills, candidates,
        status, created_by, user_email, posted, created_at, updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7,
        $8, $9, $10, $11, $12, $13,
        $14, $15, $16, $17, COALESCE($18, NOW()), NOW()
      )
      ON CONFLICT (id) DO UPDATE SET
        title = EXCLUDED.title,
        dept = EXCLUDED.dept,
        job_level = EXCLUDED.job_level,
        description = EXCLUDED.description,
        key_skills = EXCLUDED.key_skills,
        status = EXCLUDED.status,
        candidates = EXCLUDED.candidates,
        updated_at = NOW();
    `, [
      String(j.id),
      j.title || "Job Title",
      j.dept || j.department || "Engineering",
      j.jobLevel || j.job_level || "Mid-Level",
      j.reportsTo || j.reports_to || "",
      j.loc || j.location || "Remote",
      Boolean(j.isRemotePosition || j.is_remote_position),
      j.workMode || j.work_mode || "Remote",
      j.type || "Full-Time",
      j.expLevel || j.exp_level || "2-4 years",
      j.description || "",
      JSON.stringify(j.keySkills || j.key_skills || []),
      Number(j.candidates || 0),
      j.status || "Active",
      j.createdBy || j.created_by || "Admin",
      (j.userEmail || j.user_email || "").toLowerCase().trim(),
      j.posted || new Date().toISOString(),
      j.createdAt || j.created_at || new Date()
    ]);
    inserted++;
  }
  console.log(`✓ Processed ${inserted} jobs.`);
}

async function migrateCandidates(pool) {
  console.log("\n[Migration] 4. Migrating Candidates...");
  const candidates = readJsonFile("candidates.json", []);
  let inserted = 0;

  for (const c of candidates) {
    if (!c.id) continue;

    // Collect all standard fields, and pack any extra/AI outputs into extra_data
    const {
      id, name, email, phone, role, avatar, interviewDate, interview_date,
      timestamp, duration, mode, score, status, notes, summaryPoints, summary_points,
      recommendation, transcript, evaluationBreakdown, evaluation_breakdown,
      createdBy, created_by, userEmail, user_email, questionEvaluations, question_evaluations,
      terminationReason, termination_reason, audioUrl, audio_url, audioPath, audio_path,
      selectionDate, selection_date, selectionTimestamp, selection_timestamp,
      transcriptPath, transcript_path, transcriptUrl, transcript_url,
      department, recordingStatus, recording_status, jobId, job_id, userId, user_id,
      createdAt, created_at, ...extra
    } = c;

    await pool.query(`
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
        role = EXCLUDED.role,
        score = EXCLUDED.score,
        status = EXCLUDED.status,
        transcript = EXCLUDED.transcript,
        evaluation_breakdown = EXCLUDED.evaluation_breakdown,
        summary_points = EXCLUDED.summary_points,
        question_evaluations = EXCLUDED.question_evaluations,
        extra_data = EXCLUDED.extra_data,
        updated_at = NOW();
    `, [
      String(id),
      name || "Candidate",
      (email || "").toLowerCase().trim(),
      phone || "",
      role || "Candidate",
      avatar || "",
      interviewDate || interview_date || "",
      timestamp || "",
      duration || "",
      mode || "AI Interview",
      score !== undefined ? Number(score) : null,
      status || "Pending",
      notes || "",
      JSON.stringify(summaryPoints || summary_points || []),
      recommendation || "",
      JSON.stringify(transcript || []),
      JSON.stringify(evaluationBreakdown || evaluation_breakdown || []),
      createdBy || created_by || "",
      (userEmail || user_email || "").toLowerCase().trim(),
      JSON.stringify(questionEvaluations || question_evaluations || []),
      terminationReason || termination_reason || "",
      audioUrl || audio_url || "",
      audioPath || audio_path || "",
      selectionDate || selection_date || "",
      selectionTimestamp || selection_timestamp || "",
      transcriptPath || transcript_path || "",
      transcriptUrl || transcript_url || "",
      department || "",
      recordingStatus || recording_status || "Completed",
      jobId || job_id || null,
      userId !== undefined ? Number(userId) : (user_id !== undefined ? Number(user_id) : null),
      JSON.stringify(extra || {}),
      createdAt || created_at || new Date()
    ]);
    inserted++;
  }
  console.log(`✓ Processed ${inserted} candidates.`);
}

async function migrateResumes(pool) {
  console.log("\n[Migration] 5. Migrating Resumes...");
  const resumes = readJsonFile("resumes.json", []);
  let inserted = 0;

  for (const r of resumes) {
    if (!r.id) continue;
    await pool.query(`
      INSERT INTO public.resumes (
        id, candidate_id, name, email, phone, role, target_job_id, target_job_title,
        field, domain, score, status, skills, matched_skills, missing_skills,
        experience, exp_years, education, summary, key_points, raw_text,
        resume_file_name, file_url, created_by, user_email, location,
        ats_score, match_score, skills_match_pct, secondary_domains, all_skills,
        experience_entries, education_entries, missing_required_skills,
        missing_preferred_skills, breakdown, ai_analysis, resume_data,
        created_at, updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8,
        $9, $10, $11, $12, $13, $14, $15,
        $16, $17, $18, $19, $20, $21,
        $22, $23, $24, $25, $26,
        $27, $28, $29, $30, $31,
        $32, $33, $34,
        $35, $36, $37, $38,
        COALESCE($39, NOW()), NOW()
      )
      ON CONFLICT (id) DO UPDATE SET
        name = EXCLUDED.name,
        email = EXCLUDED.email,
        score = EXCLUDED.score,
        status = EXCLUDED.status,
        skills = EXCLUDED.skills,
        matched_skills = EXCLUDED.matched_skills,
        ai_analysis = EXCLUDED.ai_analysis,
        resume_data = EXCLUDED.resume_data,
        updated_at = NOW();
    `, [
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
      r.createdAt || r.created_at || new Date()
    ]);
    inserted++;
  }
  console.log(`✓ Processed ${inserted} resumes.`);
}

async function migrateInterviews(pool) {
  console.log("\n[Migration] 6. Migrating Interviews...");
  const interviews = readJsonFile("interviews.json", []);
  let inserted = 0;

  for (const iv of interviews) {
    if (!iv.id) continue;
    const { id, candidateId, candidate_id, name, email, avatar, role, company, date, dayOfWeek, day_of_week, time, timeZone, time_zone, duration, durationMins, duration_mins, linkCode, link_code, status, expiry, expiryTime, expiry_time, isExpired, is_expired, score, createdBy, created_by, userEmail, user_email, terminationReason, termination_reason, createdAt, created_at, ...extra } = iv;

    await pool.query(`
      INSERT INTO public.interviews (
        id, candidate_id, name, email, avatar, role, company, date, day_of_week,
        time, time_zone, duration, duration_mins, link_code, status, expiry,
        expiry_time, is_expired, score, created_by, user_email, termination_reason,
        metadata, created_at, updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9,
        $10, $11, $12, $13, $14, $15, $16,
        $17, $18, $19, $20, $21, $22,
        $23, COALESCE($24, NOW()), NOW()
      )
      ON CONFLICT (id) DO UPDATE SET
        name = EXCLUDED.name,
        email = EXCLUDED.email,
        status = EXCLUDED.status,
        score = EXCLUDED.score,
        metadata = EXCLUDED.metadata,
        updated_at = NOW();
    `, [
      String(id),
      candidateId || candidate_id || null,
      name || "Interview",
      (email || "").toLowerCase().trim(),
      avatar || "",
      role || "",
      company || "",
      date || "",
      dayOfWeek || day_of_week || "",
      time || "",
      timeZone || time_zone || "Asia/Kolkata",
      duration || "30m",
      durationMins || duration_mins || 30,
      linkCode || link_code || "",
      status || "Scheduled",
      expiry || "",
      expiryTime || expiry_time || "",
      Boolean(isExpired || is_expired),
      score !== undefined ? Number(score) : null,
      createdBy || created_by || "",
      (userEmail || user_email || "").toLowerCase().trim(),
      terminationReason || termination_reason || "",
      JSON.stringify(extra || {}),
      createdAt || created_at || new Date()
    ]);
    inserted++;
  }
  console.log(`✓ Processed ${inserted} interviews.`);
}

async function migrateCandidateSessions(pool) {
  console.log("\n[Migration] 7. Migrating Candidate Portal Sessions...");
  const sessions = readJsonFile("candidate_portal_sessions.json", []).concat(readJsonFile("candidate_portal_sessions_mirror.json", []));
  const seen = new Set();
  let inserted = 0;

  for (const s of sessions) {
    if (!s.id || seen.has(s.id)) continue;
    seen.add(s.id);

    const {
      id, linkCode, link_code, candidateName, candidate_name, candidateEmail, candidate_email,
      candidatePhone, candidate_phone, role, company, status, systemCheckStatus, system_check_status,
      overallScore, overall_score, score, techDepthScore, tech_depth_score, clarityScore, clarity_score,
      recommendation, elapsedSeconds, elapsed_seconds, transcripts, transcript,
      evaluationBreakdown, evaluation_breakdown, warningCount, warning_count,
      terminationReason, termination_reason, violations, proctoringStatus, proctoring_status,
      createdAt, created_at, ...extra
    } = s;

    await pool.query(`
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
        candidate_name = EXCLUDED.candidate_name,
        candidate_email = EXCLUDED.candidate_email,
        status = EXCLUDED.status,
        overall_score = EXCLUDED.overall_score,
        transcripts = EXCLUDED.transcripts,
        evaluation_breakdown = EXCLUDED.evaluation_breakdown,
        session_data = EXCLUDED.session_data,
        updated_at = NOW();
    `, [
      String(id),
      linkCode || link_code || "",
      candidateName || candidate_name || "",
      (candidateEmail || candidate_email || "").toLowerCase().trim(),
      candidatePhone || candidate_phone || "",
      role || "Software Engineer",
      company || "AvaHire Tech",
      status || "Active",
      systemCheckStatus || system_check_status || null,
      overallScore !== undefined ? Number(overallScore) : (score !== undefined ? Number(score) : (overall_score !== undefined ? Number(overall_score) : null)),
      techDepthScore || tech_depth_score || "9.2 / 10",
      clarityScore || clarity_score || "9.5 / 10",
      recommendation || "",
      Number(elapsedSeconds || elapsed_seconds || 0),
      JSON.stringify(transcripts || transcript || []),
      JSON.stringify(evaluationBreakdown || evaluation_breakdown || []),
      Number(warningCount || warning_count || 0),
      terminationReason || termination_reason || "",
      JSON.stringify(violations || []),
      proctoringStatus || proctoring_status || "Clear",
      JSON.stringify(extra || {}),
      createdAt || created_at || new Date()
    ]);
    inserted++;
  }
  console.log(`✓ Processed ${inserted} candidate portal sessions.`);
}

async function migrateProctoringViolations(pool) {
  console.log("\n[Migration] 8. Migrating Proctoring Violations...");
  const violations = readJsonFile("proctoring_violations.json", []);
  let inserted = 0;

  for (const v of violations) {
    const cleanLink = (v.linkCode || v.link_code || "").replace(/^interview_/, "").trim();
    const cleanType = String(v.violationType || v.violation_type || "unknown_violation").toLowerCase().trim();
    const severity = v.severity || v.warningLevel || v.warning_level || "warning";
    const warningNumber = Number(v.warningNumber || v.warning_number || 0);

    await pool.query(`
      INSERT INTO public.proctoring_violations (
        session_id, link_code, candidate_email, candidate_name,
        violation_type, severity, warning_number, details, metadata, timestamp, created_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NOW())
    `, [
      v.sessionId || v.session_id || "",
      cleanLink,
      (v.candidateEmail || v.candidate_email || "").toLowerCase().trim(),
      v.candidateName || v.candidate_name || "Candidate",
      cleanType,
      severity,
      warningNumber,
      v.details || `Anti-cheating event: ${cleanType}`,
      JSON.stringify(v.metadata || {}),
      v.timestamp || new Date().toISOString()
    ]);
    inserted++;
  }
  console.log(`✓ Processed ${inserted} proctoring violations.`);
}

async function migrateEmailAutomatedLogs(pool) {
  console.log("\n[Migration] 9. Migrating Automated Email Logs...");
  const logs = readJsonFile("email_automated_logs.json", []);
  let inserted = 0;

  for (const l of logs) {
    const id = l.id || `log-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    await pool.query(`
      INSERT INTO public.email_automated_logs (
        id, candidate_id, interview_id, recipient_email, recipient_name,
        reminder_type, status, sent_at, log_data, created_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())
      ON CONFLICT (id) DO NOTHING;
    `, [
      String(id),
      l.candidateId || l.candidate_id || null,
      l.interviewId || l.interview_id || null,
      (l.recipientEmail || l.recipient_email || l.email || "").toLowerCase().trim(),
      l.recipientName || l.recipient_name || l.name || "",
      l.reminderType || l.reminder_type || l.type || "reminder",
      l.status || "Sent",
      l.sentAt || l.sent_at ? new Date(l.sentAt || l.sent_at) : new Date(),
      JSON.stringify(l)
    ]);
    inserted++;
  }
  console.log(`✓ Processed ${inserted} automated email logs.`);
}

async function migrateEmailTemplatesAndSent(pool) {
  console.log("\n[Migration] 10. Migrating Email Templates & Sent Records...");
  const templates = readJsonFile("email_templates.json", []);
  for (const t of templates) {
    await pool.query(`
      INSERT INTO public.email_templates (template_key, name, subject, body, variables)
      VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT (id) DO NOTHING;
    `, [
      t.key || t.template_key || "custom",
      t.name || "Template",
      t.subject || "",
      t.body || "",
      JSON.stringify(t.variables || [])
    ]);
  }

  const sent = readJsonFile("email_sent.json", []);
  for (const s of sent) {
    if (!s.id) continue;
    await pool.query(`
      INSERT INTO public.email_sent (
        id, recipient, recipient_name, sender_email, user_email, subject, body, status, sent_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
      ON CONFLICT (id) DO NOTHING;
    `, [
      String(s.id),
      s.recipient || "",
      s.recipientName || s.recipient_name || "",
      s.senderEmail || s.sender_email || "",
      (s.userEmail || s.user_email || "").toLowerCase().trim(),
      s.subject || "",
      s.body || "",
      s.status || "Sent"
    ]);
  }
  console.log("✓ Processed email templates and sent records.");
}

async function migrateSettingsAndConfigs(pool) {
  console.log("\n[Migration] 11. Migrating Settings & Configurations...");
  
  // 1. General settings
  const settings = readJsonFile("settings.json", {});
  if (Object.keys(settings).length > 0) {
    await pool.query(`
      INSERT INTO public.app_settings (setting_key, setting_data, updated_at)
      VALUES ('general', $1, NOW())
      ON CONFLICT (setting_key) DO UPDATE SET setting_data = EXCLUDED.setting_data, updated_at = NOW();
    `, [JSON.stringify(settings)]);
  }

  // 2. Interview settings
  const ivSettings = readJsonFile("interview_settings.json", {});
  if (Object.keys(ivSettings).length > 0) {
    await pool.query(`
      INSERT INTO public.app_settings (setting_key, setting_data, updated_at)
      VALUES ('interview', $1, NOW())
      ON CONFLICT (setting_key) DO UPDATE SET setting_data = EXCLUDED.setting_data, updated_at = NOW();
    `, [JSON.stringify(ivSettings)]);
  }

  // 3. User-specific settings files
  const files = fs.readdirSync(DATA_DIR);
  for (const f of files) {
    if (f.startsWith("settings_") && f.endsWith(".json")) {
      const email = f.replace(/^settings_/, "").replace(/\.json$/, "");
      const content = readJsonFile(f, {});
      await pool.query(`
        INSERT INTO public.app_settings (setting_key, setting_data, updated_at)
        VALUES ($1, $2, NOW())
        ON CONFLICT (setting_key) DO UPDATE SET setting_data = EXCLUDED.setting_data, updated_at = NOW();
      `, [`settings:${email.toLowerCase()}`, JSON.stringify(content)]);
    } else if (f.startsWith("interview_settings_") && f.endsWith(".json")) {
      const email = f.replace(/^interview_settings_/, "").replace(/\.json$/, "");
      const content = readJsonFile(f, {});
      await pool.query(`
        INSERT INTO public.app_settings (setting_key, setting_data, updated_at)
        VALUES ($1, $2, NOW())
        ON CONFLICT (setting_key) DO UPDATE SET setting_data = EXCLUDED.setting_data, updated_at = NOW();
      `, [`interview_settings:${email.toLowerCase()}`, JSON.stringify(content)]);
    }
  }

  // 4. AWS server config
  const awsConfig = readJsonFile("aws_server_config.json", null);
  if (awsConfig) {
    await pool.query(`
      INSERT INTO public.app_settings (setting_key, setting_data, updated_at)
      VALUES ('aws_server_config', $1, NOW())
      ON CONFLICT (setting_key) DO UPDATE SET setting_data = EXCLUDED.setting_data, updated_at = NOW();
    `, [JSON.stringify(awsConfig)]);
  }

  console.log("✓ Processed all global and per-user settings into public.app_settings.");
}

async function verifyMigration(pool) {
  console.log("\n=======================================================");
  console.log("             POSTGRESQL MIGRATION VERIFICATION          ");
  console.log("=======================================================");
  const tables = [
    "users", "jobs", "candidates", "interviews", "resumes",
    "notifications", "candidate_portal_sessions", "proctoring_violations",
    "email_automated_logs", "email_templates", "app_settings"
  ];
  for (const t of tables) {
    try {
      const res = await pool.query(`SELECT COUNT(*) FROM public.${t}`);
      console.log(`Table public.${t.padEnd(25)}: ${res.rows[0].count} records`);
    } catch (e) {
      console.log(`Table public.${t.padEnd(25)}: Error (${e.message})`);
    }
  }
  console.log("=======================================================\n");
}

async function run() {
  const pool = getPool();
  if (!pool) {
    throw new Error("Unable to establish PostgreSQL pool connection.");
  }
  console.log("Connected to PostgreSQL successfully. Starting migration...");

  await ensureSchemaExtensions(pool);
  await migrateUsers(pool);
  await migrateJobs(pool);
  await migrateCandidates(pool);
  await migrateResumes(pool);
  await migrateInterviews(pool);
  await migrateCandidateSessions(pool);
  await migrateProctoringViolations(pool);
  await migrateEmailAutomatedLogs(pool);
  await migrateEmailTemplatesAndSent(pool);
  await migrateSettingsAndConfigs(pool);
  await verifyMigration(pool);

  console.log("🎉 ALL JSON DATA SUCCESSFULLY MIGRATED TO POSTGRESQL!\n");
  process.exit(0);
}

run().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});
