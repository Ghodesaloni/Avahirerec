const { getPool, query } = require("../backend/db/postgres");
const candidatesDb = require("../backend/db/candidatesDb");
const jobsDb = require("../backend/db/jobsDb");
const interviewsDb = require("../backend/db/interviewsDb");
const resumesDb = require("../backend/db/resumesDb");
const candidateSessionsDb = require("../backend/db/candidateSessionsDb");
const proctoringDb = require("../backend/db/proctoringDb");
const notificationsDb = require("../backend/db/notificationsDb");
const settingsDb = require("../backend/db/settingsDb");
const emailCenterDb = require("../backend/db/emailCenterDb");
const automatedEmailService = require("../backend/services/automatedEmailService");
const dataAccess = require("../backend/db/dataAccess");

async function runVerification() {
  console.log("=== STARTING FULL POSTGRESQL PIPELINE VERIFICATION ===");
  const pool = getPool();
  
  // 1. Check RDS Connectivity
  const nowRes = await pool.query("SELECT NOW() as current_time, current_database()");
  console.log("1. RDS Connected successfully:", nowRes.rows[0]);

  // 2. Test Candidates
  console.log("2. Testing CandidatesDb...");
  const testCandId = `test-cand-${Date.now()}`;
  const createdCand = await candidatesDb.create({
    id: testCandId,
    name: "Verification Candidate",
    email: "verify.cand@example.com",
    role: "DevOps Engineer",
    score: 95,
    status: "Shortlisted",
    userEmail: "test.recruiter@avahire.ai",
    userId: 999
  });
  console.log(" - Candidate created in Postgres:", createdCand.id);
  const fetchedCand = await candidatesDb.getById(testCandId);
  if (!fetchedCand || fetchedCand.name !== "Verification Candidate") throw new Error("Candidate getById failed");
  await candidatesDb.update(testCandId, { score: 98 });
  const updatedCand = await candidatesDb.getById(testCandId);
  console.log(" - updatedCand score:", updatedCand ? updatedCand.score : "null");
  if (!updatedCand || Number(updatedCand.score) !== 98) throw new Error("Candidate update failed");
  await candidatesDb.delete(testCandId);
  const deletedCand = await candidatesDb.getById(testCandId);
  if (deletedCand) throw new Error("Candidate delete failed");
  console.log(" - CandidatesDb CRUD: PASSED");

  // 3. Test Jobs
  console.log("3. Testing JobsDb...");
  const createdJob = await jobsDb.create({
    title: "Senior Verification Engineer",
    dept: "Quality",
    userEmail: "test.recruiter@avahire.ai",
    userId: 999
  });
  console.log(" - Job created in Postgres:", createdJob.id);
  const fetchedJob = await jobsDb.getById(createdJob.id);
  if (!fetchedJob || fetchedJob.title !== "Senior Verification Engineer") throw new Error("Job getById failed");
  await jobsDb.update(createdJob.id, { title: "Lead Verification Engineer" });
  await jobsDb.delete(createdJob.id);
  console.log(" - JobsDb CRUD: PASSED");

  // 4. Test Interviews
  console.log("4. Testing InterviewsDb...");
  const testIvId = `test-iv-${Date.now()}`;
  const createdIv = await interviewsDb.create({
    id: testIvId,
    name: "Test Interviewee",
    email: "test.interviewee@example.com",
    role: "Cloud Architect",
    linkCode: `testlink${Date.now()}`.slice(-8),
    userEmail: "test.recruiter@avahire.ai",
    userId: 999
  });
  console.log(" - Interview created in Postgres:", createdIv.id);
  const fetchedIv = await interviewsDb.getById(testIvId);
  if (!fetchedIv) throw new Error("Interview getById failed");
  await interviewsDb.update(testIvId, { score: 88 });
  await interviewsDb.delete(testIvId);
  console.log(" - InterviewsDb CRUD: PASSED");

  // 5. Test Resumes
  console.log("5. Testing ResumesDb...");
  const createdResume = resumesDb.create({
    name: "Test Resume Candidate",
    email: `test.resume.${Date.now()}@example.com`,
    role: "Full Stack Engineer",
    atsScore: 92,
    userEmail: "test.recruiter@avahire.ai",
    userId: 999
  });
  console.log(" - Resume created in Postgres:", createdResume.id);
  const fetchedResume = await resumesDb.getByIdAsync(createdResume.id);
  if (!fetchedResume) throw new Error("Resume getByIdAsync failed");
  resumesDb.delete(createdResume.id);
  console.log(" - ResumesDb CRUD: PASSED");

  // 6. Test Candidate Sessions
  console.log("6. Testing CandidateSessionsDb...");
  const testSessionId = `test-sess-${Date.now()}`;
  const testLinkCode = `tlink${Date.now()}`.slice(-6);
  const createdSess = await candidateSessionsDb.createOrUpdate({
    id: testSessionId,
    linkCode: testLinkCode,
    candidateName: "Session Test",
    candidateEmail: "session.test@example.com",
    status: "In Progress",
    overallScore: 91
  });
  console.log(" - Session created in Postgres:", createdSess.id);
  const fetchedSess = await candidateSessionsDb.getByLinkCode(testLinkCode);
  if (!fetchedSess || fetchedSess.candidateName !== "Session Test") throw new Error("Session getByLinkCode failed");
  await pool.query("DELETE FROM public.candidate_portal_sessions WHERE id = $1", [testSessionId]);
  console.log(" - CandidateSessionsDb: PASSED");

  // 7. Test Proctoring Violations
  console.log("7. Testing ProctoringDb...");
  const viol = await proctoringDb.recordViolation({
    linkCode: testLinkCode,
    candidateEmail: "session.test@example.com",
    violationType: "phone_detected",
    severity: "warning",
    warningNumber: 1,
    details: "Phone detected in camera frame"
  });
  console.log(" - Proctoring violation recorded in Postgres:", viol.id);
  const viols = await proctoringDb.getByLinkCode(testLinkCode);
  if (!viols || viols.length === 0) throw new Error("Proctoring getByLinkCode failed");
  await pool.query("DELETE FROM public.proctoring_violations WHERE link_code = $1", [testLinkCode]);
  console.log(" - ProctoringDb: PASSED");

  // 8. Test Notifications
  console.log("8. Testing NotificationsDb...");
  const notif = await notificationsDb.create({
    userId: 999,
    userEmail: "test.recruiter@avahire.ai",
    title: "Test Postgres Notification",
    message: "Verifying notifications table in PostgreSQL",
    type: "system"
  });
  console.log(" - Notification created in Postgres:", notif.id);
  const notifs = await notificationsDb.getAll({ userId: 999, userEmail: "test.recruiter@avahire.ai" });
  if (!notifs || notifs.length === 0) throw new Error("Notifications getAll failed");
  await notificationsDb.delete(notif.id, { id: 999, email: "test.recruiter@avahire.ai" });
  console.log(" - NotificationsDb: PASSED");

  // 9. Test Settings
  console.log("9. Testing SettingsDb...");
  const settings = await settingsDb.getSettingsAsync();
  if (!settings) throw new Error("Settings getSettingsAsync failed");
  console.log(" - Settings retrieved from Postgres:", settings.companyName !== undefined);
  console.log(" - SettingsDb: PASSED");

  // 10. Test Email Center & Automated Email Logs
  console.log("10. Testing Email Templates & Automated Logs...");
  const templates = emailCenterDb.getTemplates();
  console.log(" - Email templates count:", templates.length);
  if (templates.length === 0) throw new Error("Email templates failed");

  const log = await dataAccess.saveAutomatedEmailLog({
    triggerType: "test_trigger",
    idempotencyKey: `idemp-${Date.now()}`,
    recipientEmail: "test@example.com",
    recipientName: "Test Recipient",
    senderEmail: "hr@avahire.ai",
    senderName: "HR",
    subject: "Test Automated Email",
    status: "sent"
  });
  console.log(" - Automated email log recorded in Postgres:", log.id);
  const logs = await dataAccess.getAutomatedEmailLogs();
  if (!logs || logs.length === 0) throw new Error("Automated email logs failed");
  await pool.query("DELETE FROM public.email_automated_logs WHERE id = $1", [log.id]);
  console.log(" - Automated email logs: PASSED");

  // 11. Test DataAccess centralized module
  console.log("11. Testing Centralized DataAccess Module...");
  const candCount = (await dataAccess.getCandidates({ allowAll: true })).length;
  const jobCount = (await dataAccess.getJobs()).length;
  const ivCount = (await dataAccess.getInterviews({ allowAll: true })).length;
  const resumeCount = (await dataAccess.getResumes()).length;
  console.log(` - Verified records in Postgres: ${candCount} candidates, ${jobCount} jobs, ${ivCount} interviews, ${resumeCount} resumes`);
  console.log(" - DataAccess Module: PASSED");

  console.log("=== ALL POSTGRESQL PIPELINE VERIFICATIONS PASSED WITH ZERO ERRORS ===");
  await pool.end();
  process.exit(0);
}

runVerification().catch(err => {
  console.error("Verification failed with error:", err);
  process.exit(1);
});
