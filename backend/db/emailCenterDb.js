const { getPool } = require("./postgres");

const defaultTemplates = [
  {
    id: 1,
    name: "Interview Invitation",
    subject: "You're invited to interview for {{role}} at {{company}}",
    body: "Hi {{candidateName}},\n\nWe were very impressed by your background and would like to invite you for an AI-powered technical interview for the {{role}} position.\n\nPlease join using your personalized link:\n{{interviewLink}}\n\nBest regards,\nTalent Acquisition Team\n{{company}}",
    uses: 0,
    category: "Interview",
    createdAt: new Date().toISOString()
  },
  {
    id: 2,
    name: "Shortlist Confirmation",
    subject: "Great news! You've been shortlisted for {{role}}",
    body: "Dear {{candidateName}},\n\nCongratulations! Your profile has been shortlisted for the next stage of our recruitment process for {{role}}.\n\nOur team will be in touch shortly with next steps.\n\nWarm regards,\n{{company}}",
    uses: 0,
    category: "Status",
    createdAt: new Date().toISOString()
  },
  {
    id: 3,
    name: "Rejection Email",
    subject: "Update on your application for {{role}}",
    body: "Dear {{candidateName}},\n\nThank you for taking the time to speak with us. While your qualifications are impressive, we have decided to move forward with other candidates whose skills more closely align with our current needs.\n\nWe wish you the very best in your job search.\n\nSincerely,\n{{company}}",
    uses: 0,
    category: "Status",
    createdAt: new Date().toISOString()
  },
  {
    id: 4,
    name: "Offer Letter",
    subject: "Official Offer Letter - {{role}} at {{company}}",
    body: "Dear {{candidateName}},\n\nOn behalf of {{company}}, we are thrilled to offer you the position of {{role}}! We were deeply impressed by your interviews and believe you will make a tremendous impact.\n\nPlease find attached the official offer details.\n\nWelcome aboard,\n{{company}}",
    uses: 0,
    category: "Offer",
    createdAt: new Date().toISOString()
  }
];

let _templatesCache = [...defaultTemplates];

class EmailCenterDatabase {
  constructor() {
    this._loadInitialCache();
  }

  async _loadInitialCache() {
    try {
      const pool = getPool();
      const res = await pool.query("SELECT * FROM public.email_templates ORDER BY id ASC");
      if (res && res.rows && res.rows.length > 0) {
        _templatesCache = res.rows.map(r => ({
          id: Number(r.id),
          name: r.name,
          subject: r.subject,
          body: r.body,
          uses: Number(r.uses || 0),
          category: r.category || "General",
          variables: typeof r.variables === "string" ? JSON.parse(r.variables) : (r.variables || []),
          createdAt: r.created_at,
          updatedAt: r.updated_at
        }));
      }
    } catch (_) {}
  }

  getTemplates() {
    return _templatesCache;
  }

  getTemplateById(id) {
    const templates = this.getTemplates();
    return templates.find(t => t.id === Number(id)) || null;
  }

  createTemplate(data) {
    const newTemplate = {
      id: Date.now(),
      name: data.name || "Custom Template",
      subject: data.subject || "No Subject",
      body: data.body || "",
      category: data.category || "General",
      variables: Array.isArray(data.variables) ? data.variables : [],
      uses: 0,
      createdAt: new Date().toISOString()
    };
    _templatesCache.push(newTemplate);

    try {
      const pool = getPool();
      pool.query(`
        INSERT INTO public.email_templates (id, name, subject, body, category, variables, uses, created_at, updated_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), NOW())
        ON CONFLICT (id) DO UPDATE SET
          name = EXCLUDED.name,
          subject = EXCLUDED.subject,
          body = EXCLUDED.body,
          category = EXCLUDED.category,
          variables = EXCLUDED.variables,
          updated_at = NOW();
      `, [
        newTemplate.id, newTemplate.name, newTemplate.subject, newTemplate.body,
        newTemplate.category, JSON.stringify(newTemplate.variables), newTemplate.uses
      ]).catch(() => {});
    } catch (_) {}

    return newTemplate;
  }

  updateTemplate(id, data) {
    const idx = _templatesCache.findIndex(t => t.id === Number(id));
    if (idx === -1) return null;
    _templatesCache[idx] = { ..._templatesCache[idx], ...data, updatedAt: new Date().toISOString() };
    const updated = _templatesCache[idx];

    try {
      const pool = getPool();
      pool.query(`
        UPDATE public.email_templates SET
          name = COALESCE($2, name),
          subject = COALESCE($3, subject),
          body = COALESCE($4, body),
          category = COALESCE($5, category),
          uses = COALESCE($6, uses),
          updated_at = NOW()
        WHERE id = $1
      `, [
        Number(id),
        data.name || null,
        data.subject || null,
        data.body || null,
        data.category || null,
        data.uses !== undefined ? data.uses : null
      ]).catch(() => {});
    } catch (_) {}

    return updated;
  }

  getSentEmails(_filters = {}) {
    return [];
  }

  storeSmtpEmail(emailData) {
    if (emailData.templateId) {
      const tIdx = _templatesCache.findIndex(t => t.id === Number(emailData.templateId));
      if (tIdx !== -1) {
        _templatesCache[tIdx].uses = (_templatesCache[tIdx].uses || 0) + 1;
        try {
          const pool = getPool();
          pool.query("UPDATE public.email_templates SET uses = uses + 1, updated_at = NOW() WHERE id = $1", [Number(emailData.templateId)]).catch(() => {});
        } catch (_) {}
      }
    }

    return {
      id: emailData.id || `smtp-${Date.now()}`,
      recipient: emailData.recipient,
      subject: emailData.subject,
      status: "Dispatched",
      sentAt: "Just now"
    };
  }

  sendEmail(emailData) {
    return this.storeSmtpEmail({
      ...emailData,
      type: emailData.type || "Candidate Communication",
      deliveryMode: "smtp"
    });
  }
}

module.exports = new EmailCenterDatabase();
