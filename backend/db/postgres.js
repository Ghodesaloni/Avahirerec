/**
 * PostgreSQL Database Module for AvaHire
 * High-performance, connection-pooled PostgreSQL storage engine.
 * Pure PostgreSQL implementation with zero JSON file storage dependencies.
 */

require("dotenv").config();
const { Pool } = require("pg");

const rawDbUrl = (process.env.AWS_RDS_URL || process.env.DATABASE_URL || "").trim();
const rawHostFromUrl = rawDbUrl && !rawDbUrl.includes("://") ? rawDbUrl : null;

const sqlHost = process.env.DB_HOST || process.env.AWS_RDS_HOST || rawHostFromUrl || process.env.SQL_HOST || process.env.PGHOST || "localhost";
const sqlPort = parseInt(process.env.DB_PORT || process.env.AWS_RDS_PORT || process.env.SQL_PORT || process.env.PGPORT || "5432", 10);
const sqlDb = process.env.DB_NAME || process.env.AWS_RDS_DB || process.env.SQL_DB_NAME || process.env.PGDATABASE || "avahire_db";
const sqlUser = process.env.DB_USER || process.env.AWS_RDS_USER || process.env.SQL_USER || process.env.PGUSER || "postgres";
const sqlPassword = process.env.DB_PASSWORD || process.env.AWS_RDS_PASSWORD || process.env.SQL_PASSWORD || process.env.PGPASSWORD || "";
const databaseUrl = process.env.AWS_RDS_URL || process.env.DATABASE_URL;

// Normalize DATABASE_URL and strip accidental bracket wrappers if entered from template [PASSWORD]
function getCleanDatabaseUrl() {
  if (process.env.DB_HOST || process.env.AWS_RDS_HOST) {
    return null;
  }
  const rawUrl =
    process.env.AWS_RDS_URL ||
    process.env.DATABASE_URL ||
    (process.env.SQL_USER && process.env.SQL_USER.startsWith("postgresql://")
      ? process.env.SQL_USER
      : null);
  if (!rawUrl) return null;
  if (!rawUrl.startsWith("postgresql://") && !rawUrl.startsWith("postgres://")) {
    return null;
  }
  try {
    const u = new URL(rawUrl);
    let pw = decodeURIComponent(u.password);
    if (pw.startsWith("[") && pw.endsWith("]")) {
      pw = pw.slice(1, -1);
    }
    return `${u.protocol}//${u.username}:${encodeURIComponent(pw)}@${u.host}${u.pathname}`;
  } catch {
    return rawUrl;
  }
}

let pool = null;
let pgConnected = false;

// Create pool lazily
function getPool() {
  if (!pool) {
    const cleanUrl = getCleanDatabaseUrl();
    const isCloudPostgres = Boolean(
      cleanUrl && (
        cleanUrl.includes("supabase.co") ||
        cleanUrl.includes("supabase.com") ||
        cleanUrl.includes("neon.tech") ||
        cleanUrl.includes("sslmode=require") ||
        !cleanUrl.includes("localhost")
      )
    );

    const isAwsRds = Boolean(sqlHost && sqlHost.includes("rds.amazonaws.com"));
    const isRemote = Boolean(sqlHost && !sqlHost.includes("localhost") && !sqlHost.includes("127.0.0.1"));

    const poolConfig = cleanUrl
      ? {
          connectionString: cleanUrl,
          ssl: isCloudPostgres ? { rejectUnauthorized: false } : undefined,
          max: 15,
          idleTimeoutMillis: 30000,
          connectionTimeoutMillis: 10000,
        }
      : {
          host: sqlHost,
          port: sqlPort,
          database: sqlDb,
          user: sqlUser,
          password: sqlPassword,
          ssl: (isAwsRds || isRemote) ? { rejectUnauthorized: false } : undefined,
          max: 15,
          idleTimeoutMillis: 30000,
          connectionTimeoutMillis: 10000,
        };

    pool = new Pool(poolConfig);

    pool.on("error", (err) => {
      console.warn("PostgreSQL pool client warning:", err.message);
    });
  }
  return pool;
}

// Initialize tables in PostgreSQL
async function initTables() {
  let client;
  try {
    const p = getPool();
    client = await p.connect();
    pgConnected = true;

    await client.query(`
      CREATE TABLE IF NOT EXISTS public.users (
        id SERIAL PRIMARY KEY,
        email VARCHAR(255) UNIQUE NOT NULL,
        full_name VARCHAR(255) NOT NULL,
        password_hash VARCHAR(255),
        company VARCHAR(255),
        website VARCHAR(255),
        designation VARCHAR(255),
        phone VARCHAR(100),
        is_verified BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        two_factor_enabled BOOLEAN DEFAULT FALSE,
        two_factor_secret VARCHAR(255),
        backup_codes JSONB DEFAULT '[]'::jsonb,
        preferences JSONB DEFAULT '{}'::jsonb,
        interview_settings JSONB DEFAULT '{}'::jsonb,
        avatar TEXT,
        location VARCHAR(255),
        department VARCHAR(255),
        bio TEXT,
        dob VARCHAR(50),
        gender VARCHAR(50),
        linkedin VARCHAR(255),
        company_size VARCHAR(100),
        industry VARCHAR(100)
      );

      CREATE TABLE IF NOT EXISTS public.user_sessions (
        id VARCHAR(255) PRIMARY KEY,
        user_email VARCHAR(255) NOT NULL,
        session_token_hash VARCHAR(255),
        device VARCHAR(255),
        location VARCHAR(255),
        ip_address VARCHAR(100),
        user_agent TEXT,
        is_active BOOLEAN DEFAULT TRUE,
        last_activity TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        expires_at TIMESTAMP WITH TIME ZONE
      );

      CREATE TABLE IF NOT EXISTS public.verification_tokens (
        id SERIAL PRIMARY KEY,
        email VARCHAR(255) NOT NULL,
        token VARCHAR(255) UNIQUE NOT NULL,
        expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
        used BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS public.smtp_emails (
        id SERIAL PRIMARY KEY,
        message_id VARCHAR(255),
        recipient VARCHAR(255) NOT NULL,
        recipient_name VARCHAR(255),
        sender_email VARCHAR(255),
        subject TEXT NOT NULL,
        html_body TEXT,
        text_body TEXT,
        status VARCHAR(50) DEFAULT 'Sent',
        provider VARCHAR(100) DEFAULT 'Amazon Web Services (AWS)',
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        user_email VARCHAR(255),
        user_id INTEGER
      );

      CREATE TABLE IF NOT EXISTS public.jobs (
        id VARCHAR(255) PRIMARY KEY,
        title VARCHAR(255) NOT NULL,
        dept VARCHAR(255),
        job_level VARCHAR(100),
        reports_to VARCHAR(255),
        loc VARCHAR(255),
        is_remote_position BOOLEAN DEFAULT FALSE,
        work_mode VARCHAR(100),
        type VARCHAR(100),
        exp_level VARCHAR(100),
        description TEXT,
        key_skills JSONB DEFAULT '[]'::jsonb,
        candidates INTEGER DEFAULT 0,
        status VARCHAR(100) DEFAULT 'Active',
        created_by VARCHAR(255),
        user_email VARCHAR(255),
        posted VARCHAR(100),
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        user_id INTEGER
      );

      CREATE TABLE IF NOT EXISTS public.candidates (
        id VARCHAR(255) PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        email VARCHAR(255),
        phone VARCHAR(100),
        role VARCHAR(255),
        avatar TEXT,
        interview_date VARCHAR(100),
        timestamp VARCHAR(100),
        duration VARCHAR(100),
        mode VARCHAR(100),
        score NUMERIC,
        status VARCHAR(100),
        notes TEXT,
        summary_points JSONB DEFAULT '[]'::jsonb,
        recommendation TEXT,
        transcript JSONB DEFAULT '[]'::jsonb,
        evaluation_breakdown JSONB DEFAULT '[]'::jsonb,
        created_by VARCHAR(255),
        user_email VARCHAR(255),
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        question_evaluations JSONB DEFAULT '[]'::jsonb,
        termination_reason TEXT,
        audio_url TEXT,
        audio_path TEXT,
        selection_date TEXT,
        selection_timestamp TEXT,
        transcript_path TEXT,
        transcript_url TEXT,
        department VARCHAR(255),
        recording_status VARCHAR(100),
        job_id VARCHAR(255),
        user_id INTEGER,
        extra_data JSONB DEFAULT '{}'::jsonb
      );

      CREATE TABLE IF NOT EXISTS public.interviews (
        id VARCHAR(255) PRIMARY KEY,
        candidate_id VARCHAR(255),
        name VARCHAR(255) NOT NULL,
        email VARCHAR(255),
        avatar TEXT,
        role VARCHAR(255),
        company VARCHAR(255),
        date VARCHAR(100),
        day_of_week VARCHAR(100),
        time VARCHAR(100),
        time_zone VARCHAR(100) DEFAULT 'Asia/Kolkata',
        duration VARCHAR(100),
        duration_mins INTEGER DEFAULT 30,
        link_code VARCHAR(100),
        status VARCHAR(100) DEFAULT 'Scheduled',
        expiry VARCHAR(100),
        expiry_time VARCHAR(100),
        is_expired BOOLEAN DEFAULT FALSE,
        score NUMERIC,
        created_by VARCHAR(255),
        user_email VARCHAR(255),
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        termination_reason TEXT,
        metadata JSONB DEFAULT '{}'::jsonb,
        user_id INTEGER
      );

      CREATE TABLE IF NOT EXISTS public.resumes (
        id VARCHAR(255) PRIMARY KEY,
        candidate_id VARCHAR(255),
        name VARCHAR(255),
        email VARCHAR(255),
        phone VARCHAR(100),
        role VARCHAR(255),
        target_job_id VARCHAR(255),
        target_job_title VARCHAR(255),
        field VARCHAR(255),
        domain VARCHAR(255),
        score NUMERIC,
        status VARCHAR(100) DEFAULT 'Parsed',
        skills JSONB DEFAULT '[]'::jsonb,
        matched_skills JSONB DEFAULT '[]'::jsonb,
        missing_skills JSONB DEFAULT '[]'::jsonb,
        experience VARCHAR(255),
        exp_years NUMERIC,
        education TEXT,
        summary TEXT,
        key_points JSONB DEFAULT '[]'::jsonb,
        raw_text TEXT,
        resume_file_name VARCHAR(255),
        file_url TEXT,
        created_by VARCHAR(255),
        user_email VARCHAR(255),
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        location VARCHAR(255),
        ats_score NUMERIC,
        match_score NUMERIC,
        skills_match_pct NUMERIC,
        secondary_domains JSONB DEFAULT '[]'::jsonb,
        all_skills JSONB DEFAULT '[]'::jsonb,
        experience_entries JSONB DEFAULT '[]'::jsonb,
        education_entries JSONB DEFAULT '[]'::jsonb,
        missing_required_skills JSONB DEFAULT '[]'::jsonb,
        missing_preferred_skills JSONB DEFAULT '[]'::jsonb,
        breakdown JSONB DEFAULT '{}'::jsonb,
        ai_analysis JSONB DEFAULT '{}'::jsonb,
        resume_data JSONB DEFAULT '{}'::jsonb,
        user_id INTEGER
      );

      CREATE TABLE IF NOT EXISTS public.email_templates (
        id SERIAL PRIMARY KEY,
        template_key VARCHAR(100),
        name VARCHAR(255) NOT NULL,
        subject TEXT NOT NULL,
        body TEXT NOT NULL,
        category VARCHAR(100),
        is_default BOOLEAN DEFAULT FALSE,
        variables JSONB DEFAULT '[]'::jsonb,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS public.email_sent (
        id VARCHAR(255) PRIMARY KEY,
        recipient VARCHAR(255) NOT NULL,
        recipient_name VARCHAR(255),
        sender_email VARCHAR(255),
        user_email VARCHAR(255),
        subject TEXT NOT NULL,
        body TEXT NOT NULL,
        status VARCHAR(100) DEFAULT 'Sent',
        sent_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        user_id INTEGER
      );

      CREATE TABLE IF NOT EXISTS public.app_settings (
        setting_key VARCHAR(100) PRIMARY KEY,
        setting_data JSONB NOT NULL,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS public.candidate_portal_sessions (
        id VARCHAR(255) PRIMARY KEY,
        link_code VARCHAR(100),
        candidate_name VARCHAR(255),
        candidate_email VARCHAR(255),
        candidate_phone VARCHAR(100),
        role VARCHAR(255),
        company VARCHAR(255),
        status VARCHAR(100) DEFAULT 'In Progress',
        system_check_status VARCHAR(100),
        overall_score NUMERIC,
        tech_depth_score VARCHAR(100),
        clarity_score VARCHAR(100),
        recommendation TEXT,
        elapsed_seconds INTEGER DEFAULT 0,
        transcripts JSONB DEFAULT '[]'::jsonb,
        evaluation_breakdown JSONB DEFAULT '[]'::jsonb,
        warning_count INTEGER DEFAULT 0,
        termination_reason TEXT,
        violations JSONB DEFAULT '[]'::jsonb,
        proctoring_status VARCHAR(100) DEFAULT 'Clear',
        session_data JSONB DEFAULT '{}'::jsonb,
        completed_at TIMESTAMP WITH TIME ZONE,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS public.app_collections (
        collection_name VARCHAR(100) PRIMARY KEY,
        data JSONB NOT NULL,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS public.proctoring_violations (
        id SERIAL PRIMARY KEY,
        session_id VARCHAR(255),
        link_code VARCHAR(100),
        candidate_email VARCHAR(255),
        candidate_name VARCHAR(255),
        violation_type VARCHAR(100) NOT NULL,
        severity VARCHAR(50) DEFAULT 'warning',
        warning_number INTEGER DEFAULT 0,
        details TEXT,
        metadata JSONB DEFAULT '{}'::jsonb,
        timestamp TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS public.notifications (
        id VARCHAR(255) PRIMARY KEY,
        user_email VARCHAR(255) NOT NULL,
        title VARCHAR(255) NOT NULL,
        message TEXT NOT NULL,
        type VARCHAR(100) DEFAULT 'general',
        category VARCHAR(100) DEFAULT 'general',
        event_key VARCHAR(100),
        link VARCHAR(255),
        unread BOOLEAN DEFAULT TRUE,
        icon VARCHAR(100),
        icon_bg VARCHAR(100),
        metadata JSONB DEFAULT '{}'::jsonb,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        user_id INTEGER
      );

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

    console.log("✓ PostgreSQL connected: all relational tables and JSONB columns verified.");
  } catch (err) {
    pgConnected = false;
    console.warn("PostgreSQL connection notice:", err.message);
  } finally {
    if (client) client.release();
  }
}

initTables().catch((err) => {
  console.warn("Initial PostgreSQL connection attempt:", err.message);
});

// Save or update user directly in PostgreSQL
async function saveUser(userData) {
  const { email, fullName, passwordHash, company, website, designation, phone, isVerified } = userData;
  const p = getPool();
  const cleanEmail = (email || "").toLowerCase().trim();

  const res = await p.query(`
    INSERT INTO public.users (
      email, full_name, password_hash, company, website, designation, phone, is_verified, updated_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
    ON CONFLICT (email) DO UPDATE SET
      full_name = COALESCE(EXCLUDED.full_name, public.users.full_name),
      password_hash = COALESCE(EXCLUDED.password_hash, public.users.password_hash),
      company = COALESCE(EXCLUDED.company, public.users.company),
      website = COALESCE(EXCLUDED.website, public.users.website),
      designation = COALESCE(EXCLUDED.designation, public.users.designation),
      phone = COALESCE(EXCLUDED.phone, public.users.phone),
      is_verified = COALESCE(EXCLUDED.is_verified, public.users.is_verified),
      updated_at = NOW()
    RETURNING *;
  `, [
    cleanEmail,
    fullName || cleanEmail.split("@")[0],
    passwordHash || null,
    company || "",
    website || "",
    designation || "",
    phone || "",
    isVerified !== undefined ? Boolean(isVerified) : false
  ]);

  return mapUserRow(res.rows[0]);
}

// Reset password for user
async function resetPassword(email, newPasswordHash) {
  const p = getPool();
  const cleanEmail = (email || "").toLowerCase().trim();
  const res = await p.query(
    "UPDATE public.users SET password_hash = $1, updated_at = NOW() WHERE LOWER(email) = LOWER($2) RETURNING *;",
    [newPasswordHash, cleanEmail]
  );
  return (res.rowCount || 0) > 0;
}

// Save verification token in PostgreSQL
async function saveVerificationToken(email, token, expiresAt) {
  const p = getPool();
  const res = await p.query(
    "INSERT INTO public.verification_tokens (email, token, expires_at) VALUES ($1, $2, $3) RETURNING *;",
    [email.toLowerCase().trim(), token, expiresAt]
  );
  return res.rows[0];
}

// Find verification token in PostgreSQL
async function findVerificationToken(token) {
  const p = getPool();
  const res = await p.query(
    "SELECT * FROM public.verification_tokens WHERE token = $1 LIMIT 1;",
    [token]
  );
  return res.rows[0] || null;
}

// Consume verification token in PostgreSQL
async function consumeVerificationToken(token) {
  const p = getPool();
  const res = await p.query(
    "UPDATE public.verification_tokens SET used = true WHERE token = $1 RETURNING *;",
    [token]
  );
  if (res.rows.length > 0) {
    await p.query("UPDATE public.users SET is_verified = true WHERE LOWER(email) = LOWER($1);", [res.rows[0].email]);
    return true;
  }
  return false;
}

// Verify recovery token
async function verifyRecoveryToken(token) {
  const record = await findVerificationToken(token);
  if (!record || record.used) return { valid: false, message: "Token not found or already used" };
  if (new Date(record.expires_at) < new Date()) return { valid: false, message: "Token has expired" };
  return { valid: true, email: record.email };
}

// Reset password with token
async function resetPasswordWithToken(token, newPasswordHash) {
  const check = await verifyRecoveryToken(token);
  if (!check.valid) return false;
  await resetPassword(check.email, newPasswordHash);
  await consumeVerificationToken(token);
  return true;
}

// Get user by email from PostgreSQL
async function getUserByEmail(email) {
  if (!email) return null;
  const cleanEmail = String(email).toLowerCase().trim();
  const p = getPool();
  const res = await p.query("SELECT * FROM public.users WHERE LOWER(email) = LOWER($1) LIMIT 1;", [cleanEmail]);
  if (res.rows.length === 0) return null;
  return mapUserRow(res.rows[0]);
}

// Update user profile in PostgreSQL
async function updateUserProfile(email, profileData) {
  const cleanEmail = (email || "").toLowerCase().trim();
  const p = getPool();
  const allowed = [
    "full_name", "company", "website", "designation", "phone", "avatar",
    "location", "department", "bio", "dob", "gender", "linkedin", "company_size", "industry",
    "preferences", "interview_settings"
  ];

  const sets = [];
  const params = [cleanEmail];

  for (const [key, val] of Object.entries(profileData)) {
    const snakeKey = key.replace(/[A-Z]/g, letter => `_${letter.toLowerCase()}`);
    if (allowed.includes(snakeKey)) {
      params.push(typeof val === "object" && val !== null ? JSON.stringify(val) : val);
      sets.push(`${snakeKey} = $${params.length}`);
    }
  }

  if (sets.length === 0) return getUserByEmail(cleanEmail);

  sets.push("updated_at = NOW()");
  const sql = `UPDATE public.users SET ${sets.join(", ")} WHERE LOWER(email) = LOWER($1) RETURNING *;`;
  const res = await p.query(sql, params);
  if (res.rows.length === 0) return null;
  return mapUserRow(res.rows[0]);
}

// Save sent SMTP email to PostgreSQL
async function saveSmtpEmail({ messageId, recipient, recipientName, senderEmail, subject, htmlBody, textBody, userEmail, userId }) {
  const p = getPool();
  const res = await p.query(`
    INSERT INTO public.smtp_emails (
      message_id, recipient, recipient_name, sender_email, subject, html_body, text_body, user_email, user_id
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
    RETURNING *;
  `, [
    messageId || null,
    recipient,
    recipientName || null,
    senderEmail || null,
    subject,
    htmlBody || null,
    textBody || null,
    userEmail ? userEmail.toLowerCase().trim() : null,
    userId || null
  ]);
  return res.rows[0];
}

// Get sent SMTP emails from PostgreSQL
async function getSmtpEmails(filters = {}) {
  const p = getPool();
  let sql = "SELECT * FROM public.smtp_emails";
  const params = [];
  const conditions = [];

  const userEmail = (filters.userEmail || (filters.user && filters.user.email) || "").toLowerCase().trim();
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

// Get all users from PostgreSQL
async function getAllUsers() {
  const p = getPool();
  const res = await p.query("SELECT * FROM public.users ORDER BY id ASC");
  return (res.rows || []).map(mapUserRow);
}

// Direct query wrapper
async function query(text, params) {
  const p = getPool();
  return p.query(text, params);
}

function mapUserRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    uid: `usr_${row.id}`,
    email: row.email,
    fullName: row.full_name,
    name: row.full_name,
    company: row.company || "AvaHire",
    companyName: row.company || "AvaHire",
    website: row.website || "",
    companyWebsite: row.website || "",
    designation: row.designation || "HR Administrator",
    jobTitle: row.designation || "HR Administrator",
    phone: row.phone || "",
    password_hash: row.password_hash,
    passwordHash: row.password_hash,
    isVerified: Boolean(row.is_verified),
    avatar: row.avatar || "",
    location: row.location || "",
    department: row.department || "Human Resources",
    bio: row.bio || "",
    dob: row.dob || "",
    displayDob: row.dob || "",
    gender: row.gender || "",
    linkedin: row.linkedin || "",
    companySize: row.company_size || "",
    industry: row.industry || "",
    preferences: row.preferences || {},
    interviewSettings: row.interview_settings || {},
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function isPgConnected() {
  return pgConnected;
}

function getConnectionStatus() {
  return {
    connected: pgConnected,
    mode: "PostgreSQL (Cloud / RDS Dedicated Database)",
    host: sqlHost,
    port: sqlPort,
    database: sqlDb,
    user: sqlUser,
    hasUrlConfigured: Boolean(process.env.AWS_RDS_URL || process.env.DATABASE_URL)
  };
}

module.exports = {
  getPool,
  initTables,
  isPgConnected,
  getConnectionStatus,
  saveUser,
  resetPassword,
  saveVerificationToken,
  findVerificationToken,
  consumeVerificationToken,
  verifyRecoveryToken,
  resetPasswordWithToken,
  getUserByEmail,
  getAllUsers,
  saveSmtpEmail,
  getSmtpEmails,
  updateUserProfile,
  query,
};
