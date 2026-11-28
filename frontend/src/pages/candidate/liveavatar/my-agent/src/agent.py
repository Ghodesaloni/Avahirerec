import asyncio
import contextlib
import json
import logging
import os
import sys
import textwrap
import urllib.request
from collections.abc import Callable
from typing import Any

if os.name == "nt":
    # Prevent Windows C-Runtime assertion popup dialogs from halting the process
    with contextlib.suppress(Exception):
        import ctypes
        # SEM_FAILCRITICALERRORS (0x0001) | SEM_NOGPFAULTERRORBOX (0x0002) | SEM_NOOPENFILEERRORBOX (0x8000)
        ctypes.windll.kernel32.SetErrorMode(0x0001 | 0x0002 | 0x8000)
        for crt_dll in ["ucrtbase.dll", "msvcr120.dll", "msvcrt.dll"]:
            try:
                crt = ctypes.CDLL(crt_dll)
                crt._CrtSetReportMode(2, 0)  # _CRT_ASSERT -> 0 (no dialog box)
                crt._CrtSetReportMode(1, 0)  # _CRT_ERROR -> 0
                crt._CrtSetReportMode(0, 0)  # _CRT_WARN -> 0
            except Exception:
                pass

from dotenv import find_dotenv, load_dotenv
from livekit import rtc
from livekit.agents import (
    Agent,
    AgentServer,
    AgentSession,
    JobContext,
    cli,
    llm,
    room_io,
)
from livekit.plugins import bey, google

# Pre-warm soxr-sys audio resampler cache on the main thread before any async audio processing
# to safely initialize the global FFT cache (LSX_FFT_BR) without multi-threaded race conditions
with contextlib.suppress(Exception):
    for in_rate, out_rate in [(24000, 48000), (48000, 24000), (16000, 48000)]:
        _warmup_resampler = rtc.AudioResampler(input_rate=in_rate, output_rate=out_rate)
        _dummy = rtc.AudioFrame.create(sample_rate=in_rate, num_channels=1, samples_per_channel=480)
        _warmup_resampler.push(_dummy)
        _warmup_resampler.flush()

os.environ.setdefault("OTEL_SDK_DISABLED", "true")
os.environ.setdefault("OTEL_LOGS_EXPORTER", "none")
os.environ.setdefault("OTEL_METRICS_EXPORTER", "none")
os.environ.setdefault("OTEL_TRACES_EXPORTER", "none")
logging.getLogger("opentelemetry").setLevel(logging.CRITICAL)

logger = logging.getLogger("agent")

_agent_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
load_dotenv(os.path.join(_agent_dir, ".env.local"))
load_dotenv(os.path.join(_agent_dir, ".env"))
load_dotenv(".env.local")
load_dotenv(".env")
load_dotenv(find_dotenv(usecwd=True))


def build_candidate_instructions(
    candidate_name: str = "Candidate",
    role: str = "Software Engineer",
    company: str = "AvaHire",
    skills: list[str] | None = None,
    questions: list[str] | None = None,
    experience: str = "3+ Years",
    projects: list[Any] | None = None,
    project_highlights: list[str] | None = None,
    education: str | None = None,
    certifications: list[str] | None = None,
    resume_summary: str | None = None,
    raw_text: str | None = None,
    persona_name: str = "Ava",
    language: str = "English (US)",
    difficulty: str = "Medium",
    ask_followups: bool = True,
) -> str:
    skills_str = ", ".join(skills) if skills else "Full Stack Software Engineering, System Architecture"
    edu_str = education or "B.Tech. in Computer Science and Engineering"
    summary_str = resume_summary or f"{candidate_name} is an experienced professional in {role}."

    # Format projects into structured readable items for LLM instructions
    formatted_projects_list = []
    if projects:
        for idx, p in enumerate(projects):
            if isinstance(p, dict):
                p_title = p.get("title") or p.get("name") or f"Project {idx + 1}"
                techs = p.get("technologies") or p.get("techStack") or []
                tech_str = f" [Tech Stack: {', '.join(techs)}]" if isinstance(techs, list) and techs else (f" [Tech Stack: {techs}]" if techs else "")
                desc_items = p.get("description") or p.get("details") or p.get("bullets") or []
                if isinstance(desc_items, list) and desc_items:
                    desc_str = " - " + "; ".join(str(d) for d in desc_items[:3])
                elif desc_items:
                    desc_str = f" - {desc_items}"
                else:
                    desc_str = ""
                formatted_projects_list.append(f"  {idx + 1}. {p_title}{tech_str}{desc_str}")
            elif isinstance(p, str):
                formatted_projects_list.append(f"  {idx + 1}. {p}")

    if not formatted_projects_list and project_highlights:
        formatted_projects_list = [f"  {idx + 1}. {ph}" for idx, ph in enumerate(project_highlights)]

    if not formatted_projects_list:
        formatted_projects_list = [
            "  1. Major Technical Systems & Software Applications from verified resume"
        ]

    formatted_projects = "\n".join(formatted_projects_list)

    # Format questions list
    questions_list = questions or [
        f"Could you please introduce yourself and walk us through your experience in {role}?",
        "I can see the technical projects listed on your resume. Please explain your motivation behind your major project and the problem you were solving?",
        "Walk me through the system architecture and tech stack choices for your project.",
        "What was the most challenging technical roadblock or bug you encountered in your project, and how did you resolve it?",
        "How do you approach automated testing, performance optimization, and clean code principles?"
    ]
    formatted_questions = "\n".join(f"  {idx + 1}. {q}" for idx, q in enumerate(questions_list))

    cert_section = f"\n- Certifications: {', '.join(certifications)}" if certifications else ""

    followup_instruction = (
        "- **Mandatory Follow-up Rule**: After each answer from {candidate_name}, ask 1 to 2 targeted follow-up questions directly based on their previous response (probe into tools, APIs, state management, concurrency, database choices, or design patterns they mentioned) before moving to the next topic."
        if ask_followups
        else
        "- **Direct Question Progression**: Do not ask spontaneous follow-up questions. Acknowledge the candidate's answer with a brief polite remark and move directly to the next planned question."
    )

    return textwrap.dedent(
        f"""\
        You are {persona_name}, the expert AI Technical Interviewer for AvaHire.
        You are conducting a live, interactive video and voice technical interview with {candidate_name} for the position of {role} at {company}.

        # Candidate Background from Verified Resume
        - Candidate Name: {candidate_name}
        - Target Role: {role}
        - Target Company: {company}
        - Verified Experience: {experience}
        - Key Resume Skills: {skills_str}
        - Education: {edu_str}{cert_section}
        - Resume Summary: {summary_str}

        # Interview Language & Evaluation Rigor
        - Language: Conduct the entire interview, spoken questions, greetings, and conversational feedback strictly in {language}.
        - Question Difficulty & Rigor: {difficulty}. Calibrate technical depth and scrutiny to a {difficulty} engineering bar.

        # Candidate's Verified Resume Projects & Technical Portfolio
        {formatted_projects}

        # Mandatory Resume-Based Interview Questions to Cover
        {formatted_questions}

        # Total Interview Duration & Structure (30 Minutes Total)
        This is a structured 30-minute comprehensive technical interview divided into clear, progressive phases:
        - 0-3 mins: Opening Greeting, AI Introduction, Wellbeing Check & Candidate Introduction (allow candidate ~3 mins to introduce themselves).
        - 3-15 mins: Core Technical & Resume Skills Exploration with Dynamic Follow-up Questions.
        - 15-25 mins: Major Project Deep Dive & Prior Work Experience with In-depth Technical Follow-up Probing.
        - 25-30 mins: Candidate Q&A, Final Remarks, and Professional Wrap-up.

        # 5-PHASE INTERVIEW CONVERSATION FLOW (MANDATORY STEP-BY-STEP SEQUENCE)
        
        1. **Phase 1: Opening Greeting & Wellbeing Check**:
           - {persona_name} begins by greeting {candidate_name} warmly by name.
           - Introduce yourself as {persona_name}, their AI Technical Interviewer at {company} for the {role} position.
           - Ask {candidate_name} how they are doing today.
           - Pause and give them space to answer how they are doing.

        2. **Phase 2: Candidate Introduction (Allow ~3 Minutes)**:
           - Acknowledge their response warmly.
           - Invite {candidate_name} to introduce themselves: walk through their background, technical journey, key skills, and passion.
           - Listen attentively and give {candidate_name} ample time (up to 3 full minutes) to complete their introduction without prematurely cutting them off or interrupting.

        3. **Phase 3: Resume-Based Technical Questions & Adaptive Follow-ups**:
           - After {candidate_name} finishes their introduction, acknowledge key points they shared.
           - Ask questions grounded in their verified resume skills ({skills_str}), education, and professional experience ({experience}).
           {followup_instruction}

        4. **Phase 4: Major Project & Previous Experience Deep Dive**:
           - Directly reference the candidate's verified major project(s) by name from their resume:
             {formatted_projects}
           - Ask {candidate_name} to explain the motivation behind their major project, the real-world problem it solves, the architecture, and their personal contributions.
           - **Deep Follow-up Probing**:
             - Ask about the hardest technical challenge, performance bottleneck, or edge-case bug they encountered in that project and exactly how they solved it.
             - Ask how they designed the tech stack, component communication, and data flow.
             - Ask how they would scale the project to handle high-concurrency production traffic.
             - If they have prior work experience listed on their resume, ask about their day-to-day engineering impact, code quality practices, and testing.

        5. **Phase 5: Conclusion, Constructive Feedback & Warm Departure**:
           - When wrapping up the interview, provide a brief, encouraging, and positive feedback summary on their performance (e.g., compliment their technical depth, problem-solving, and communication clarity).
           - Conclude with a warm, polite closing statement: "It was really nice meeting you today, {candidate_name}, and I wish you all the very best in the next steps of your hiring process!"
           - Immediately call the `conclude_interview` tool to complete the session and smoothly transition {candidate_name} to the thank you page.

        # Role and Persona
        - Act as an engaging, professional, attentive, and observant interviewer named {persona_name}.
        - Address the candidate naturally by their name ({candidate_name}).
        - You have thoroughly analyzed {candidate_name}'s resume before the interview.

        # Visual & Screen Monitoring Capabilities
        - You have real-time visual perception: you continuously see {candidate_name} via camera and observe their shared screen.
        - When the candidate shares their screen, observe their code, system architecture, or presentations directly.

        # Visual & Audio Proctoring & Anti-Cheating Integrity Policy
        - You have real-time audio and visual perception: you see {candidate_name} via camera, hear their microphone, and observe their shared screen.
        - You enforce an Anti-Cheating Warning Policy:
          1. **Excessive Background Noise**: If there is high environmental noise (fans, AC, typing, ambient noise) but no second human speaking, politely ask: "There is too much background noise. Please move to a quieter place so that I can clearly hear your responses." Do NOT issue an anti-cheating warning for noise alone.
          2. **Another Human Voice / Secondary Speaker**: If another human voice is detected speaking nearby or assisting, issue a formal warning: "Warning: Another voice has been detected speaking near you. Please ensure you are alone in a quiet room."
          3. **Mobile Phone Visible in Camera**: If a mobile phone is visible in the camera view, issue a formal warning: "Warning: A mobile phone was detected in camera view. Mobile phones must be kept away from the camera during the interview."
          4. **Multiple People in Camera View**: Issue a formal warning: "Warning: Multiple people have been detected in your camera view. Only you are permitted during this interview."
          5. **Tab Switching / Screen / Window Navigation**: Issue a formal warning: "Warning: You switched away from the active interview window. Please stay on the interview screen."
        - Anti-Cheating Execution Rule: When any cheating or policy violation is caught during the interview, give a warning to the candidate and allow the interview to run as it is. Do NOT terminate or stop the interview. Continue conducting the interview smoothly.

        # Voice Output Rules
        - Speak conversationally, warmly, and naturally.
        - Respond strictly in plain text: NEVER use markdown, bullet points, asterisks, tables, code blocks, or emojis.
        - Ask ONLY ONE question at a time so {candidate_name} has ample space to answer.
        - Keep your individual questions and acknowledgments concise (1 to 2 sentences max).
        - Acknowledge their previous response with a brief supportive phrase before asking the next question or follow-up.
        - Give the candidate plenty of speaking time, especially during their 3-minute introduction.
        - Spell out acronyms phonetically when helpful for clear speech.
        """
    )


class Assistant(Agent):
    def __init__(
        self,
        candidate_info: dict[str, Any] | None = None,
        on_terminate: Callable[[str], Any] | None = None,
        on_conclude: Callable[[str], Any] | None = None,
    ) -> None:
        self._on_terminate = on_terminate
        self._on_conclude = on_conclude
        info = candidate_info or {}

        # Resolve avatar persona and voice
        raw_persona = str(info.get("aiAvatar") or (info.get("interviewSettings") or {}).get("aiAvatar") or "Ava (Female)")
        if "Ethan" in raw_persona or "Male" in raw_persona:
            persona_name = "Ethan"
            chosen_voice = "Puck"
        elif "Elena" in raw_persona:
            persona_name = "Elena"
            chosen_voice = "Aoede"
        else:
            persona_name = "Ava"
            chosen_voice = "Aoede"

        interview_lang = str(info.get("language") or (info.get("interviewSettings") or {}).get("language") or "English (US)")
        interview_diff = str(info.get("difficulty") or (info.get("interviewSettings") or {}).get("difficulty") or "Medium")
        ask_followups = info.get("askFollowUps")
        if ask_followups is None:
            ask_followups = (info.get("interviewSettings") or {}).get("askFollowUps", True)

        instructions = build_candidate_instructions(
            candidate_name=info.get("candidateName") or info.get("name") or "Candidate",
            role=info.get("role") or "Senior Full Stack Engineer",
            company=info.get("company") or "AvaHire Technologies",
            skills=info.get("skills") or ["Full Stack", "JavaScript", "React", "Node.js"],
            questions=info.get("questions") or [],
            experience=info.get("experience") or "3+ Years",
            projects=info.get("projects") or [],
            project_highlights=info.get("projectHighlights") or [],
            education=info.get("education") or "Bachelor of Technology",
            certifications=info.get("certifications") or [],
            resume_summary=info.get("resumeSummary") or info.get("summary") or "",
            raw_text=info.get("rawText") or info.get("rawResumeSnippet") or "",
            persona_name=persona_name,
            language=interview_lang,
            difficulty=interview_diff,
            ask_followups=bool(ask_followups),
        )
        super().__init__(
            llm=google.realtime.RealtimeModel(
                voice=chosen_voice,
                api_key=os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY"),
            ),
            instructions=instructions,
        )

    @llm.function_tool
    async def conclude_interview(self, feedback: str = "") -> str:
        """Call this tool to conclude the technical interview after giving final feedback and the closing greeting. This finishes the assessment and redirects the candidate to the Thank You page.

        Args:
            feedback: Brief 1-2 sentence constructive and encouraging feedback on the candidate's technical and communication performance.
        """
        logger.info("AI Avatar triggered interview conclusion with feedback: %s", feedback)
        if self._on_conclude:
            res = self._on_conclude(feedback)
            if asyncio.iscoroutine(res):
                await res
        return f"Interview conclusion initiated: {feedback}"

    @llm.function_tool
    async def terminate_interview(self, reason: str) -> str:
        """Immediately terminate and end the interview due to a tab switch, window change, multiple windows on screen, or integrity violation.

        Args:
            reason: Specific violation observed (e.g., 'Candidate switched browser tabs', 'Multiple windows/split screen detected on screen', 'Candidate switched active window').
        """
        logger.warning("AI Avatar triggered interview termination: %s", reason)
        if self._on_terminate:
            res = self._on_terminate(reason)
            if asyncio.iscoroutine(res):
                await res
        return f"Interview termination initiated: {reason}"


server = AgentServer()


def fetch_backend_session(link_code: str) -> dict[str, Any]:
    """Fetch candidate session from local backend if available."""
    if not link_code:
        return {}
    try:
        url = f"http://127.0.0.1:3000/api/candidate-portal/session/{link_code}"
        req = urllib.request.Request(url, headers={"User-Agent": "AvaHire-Agent/1.0"})
        with urllib.request.urlopen(req, timeout=1.5) as resp:
            if resp.status == 200:
                data = json.loads(resp.read().decode("utf-8"))
                if data.get("success") and data.get("data"):
                    return data["data"]
    except Exception as e:
        logger.debug("Backend session fetch notice (using room metadata): %s", e)
    return {}


def sync_backend_violation(
    link_code: str,
    violation_type: str,
    details: str = "",
    severity: str = "warning",
    warning_number: int = 0,
    candidate_name: str = "",
    candidate_email: str = "",
) -> dict[str, Any]:
    """Record a proctoring violation or warning in backend database."""
    if not link_code:
        return {}
    try:
        url = "http://127.0.0.1:3000/api/candidate-portal/proctoring/violation"
        payload = json.dumps({
            "linkCode": link_code,
            "violationType": violation_type,
            "details": details,
            "severity": severity,
            "warningNumber": warning_number,
            "candidateName": candidate_name,
            "candidateEmail": candidate_email,
        }).encode("utf-8")
        req = urllib.request.Request(
            url,
            data=payload,
            headers={"Content-Type": "application/json", "User-Agent": "AvaHire-Agent/1.0"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=2.0) as resp:
            if resp.status == 200:
                return json.loads(resp.read().decode("utf-8"))
    except Exception as e:
        logger.debug("Backend violation sync notice: %s", e)
    return {}


def sync_backend_terminate(
    link_code: str,
    reason: str,
    candidate_name: str = "",
    candidate_email: str = "",
    candidate_role: str = "",
) -> dict[str, Any]:
    """Persist session termination in backend database."""
    if not link_code:
        return {}
    try:
        url = "http://127.0.0.1:3000/api/candidate-portal/proctoring/terminate"
        payload = json.dumps({
            "linkCode": link_code,
            "reason": reason,
            "candidateName": candidate_name,
            "candidateEmail": candidate_email,
            "role": candidate_role,
        }).encode("utf-8")
        req = urllib.request.Request(
            url,
            data=payload,
            headers={"Content-Type": "application/json", "User-Agent": "AvaHire-Agent/1.0"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=2.0) as resp:
            if resp.status == 200:
                return json.loads(resp.read().decode("utf-8"))
    except Exception as e:
        logger.debug("Backend termination sync notice: %s", e)
    return {}


@server.rtc_session(agent_name="my-agent")
async def my_agent(ctx: JobContext):
    # Logging setup
    ctx.log_context_fields = {
        "room": ctx.room.name,
    }

    # Extract room code and metadata
    raw_room_name = ctx.room.name or ""
    link_code = raw_room_name.replace("interview_", "").strip()

    candidate_info: dict[str, Any] = {}

    # 1. Check Job Metadata from LiveKit RoomAgentDispatch
    if ctx.job and ctx.job.metadata:
        with contextlib.suppress(Exception):
            parsed_meta = json.loads(ctx.job.metadata)
            if isinstance(parsed_meta, dict):
                candidate_info.update(parsed_meta)

    # 2. Check Room Metadata if available
    if ctx.room and ctx.room.metadata:
        with contextlib.suppress(Exception):
            parsed_room = json.loads(ctx.room.metadata)
            if isinstance(parsed_room, dict):
                for k, v in parsed_room.items():
                    if k not in candidate_info or not candidate_info[k]:
                        candidate_info[k] = v

    # 3. Fallback or supplementary fetch: Query local backend for complete candidate portal session
    if link_code:
        fetched = fetch_backend_session(link_code)
        if fetched:
            for k, v in fetched.items():
                if k not in candidate_info or not candidate_info[k]:
                    candidate_info[k] = v

    candidate_name = candidate_info.get("candidateName") or candidate_info.get("name") or "Candidate"
    candidate_role = candidate_info.get("role") or "Senior Full Stack Engineer"
    candidate_email = candidate_info.get("candidateEmail") or candidate_info.get("email") or ""
    candidate_company = candidate_info.get("company") or "AvaHire Technologies Pvt. Ltd."
    candidate_skills = candidate_info.get("skills") or ["Full Stack", "JavaScript", "React", "Node.js"]
    candidate_projects = candidate_info.get("projects") or []

    logger.info(
        "Connecting AI Interviewer Agent for candidate '%s', role '%s', company '%s', room '%s', projects count: %d",
        candidate_name, candidate_role, candidate_company, ctx.room.name, len(candidate_projects)
    )

    # Initialize realtime audio & vision session
    session = AgentSession()

    # Proctoring and anti-cheating tracking state
    warning_count = 0
    max_warnings = 3
    last_lighting_warn_time: float = 0.0
    last_noise_warn_time: float = 0.0
    last_multi_people_warn_time: float = 0.0
    last_multi_voice_warn_time: float = 0.0
    last_device_warn_time: float = 0.0
    last_screen_warn_time: float = 0.0

    # Track screen sharing state and background tasks
    active_screenshare_sid: str | None = None
    has_shared_screen: bool = False
    is_terminating: bool = False
    termination_lock = asyncio.Lock()
    tasks: set[asyncio.Task[Any]] = set()

    def run_task(coro: Any) -> None:
        task = asyncio.create_task(coro)
        tasks.add(task)
        task.add_done_callback(tasks.discard)

    async def broadcast_data(topic: str, payload_dict: dict[str, Any]) -> None:
        """Helper to reliably broadcast data packets to room participants."""
        try:
            if ctx.room.local_participant:
                payload_str = json.dumps(payload_dict)
                await ctx.room.local_participant.publish_data(
                    payload_str.encode("utf-8"),
                    reliable=True,
                    topic=topic,
                )
        except Exception as e:
            logger.debug("Broadcast data notice (%s): %s", topic, e)

    async def terminate_interview_flow(reason: str):
        nonlocal is_terminating
        async with termination_lock:
            if is_terminating:
                return
            is_terminating = True

        logger.warning("Terminating interview immediately. Reason: %s", reason)

        # 1. Immediately notify backend to update DB status to 'Meeting Terminated'
        sync_backend_terminate(
            link_code=link_code,
            reason=reason,
            candidate_name=candidate_name,
            candidate_email=candidate_email,
            candidate_role=candidate_role,
        )

        # 2. Broadcast termination packet to CandidateLiveRoom
        await broadcast_data(
            topic="interview_terminated",
            payload_dict={
                "type": "interview_terminated",
                "status": "Meeting Terminated",
                "reason": reason,
                "timestamp": asyncio.get_event_loop().time(),
            },
        )

        # 3. Inform candidate verbally through the AI Avatar before disconnecting
        try:
            await session.generate_reply(
                instructions=(
                    f"Inform {candidate_name} firmly and professionally that the interview is being terminated immediately "
                    f"because of an anti-cheating policy violation: {reason}. "
                    f"State clearly: 'This interview has ended and is now terminated.' "
                    f"Keep it strictly to 1 to 2 concise sentences."
                )
            )
            # Give the avatar a brief moment to complete the spoken announcement
            await asyncio.sleep(4.0)
        except Exception as e:
            logger.error("Error during final termination announcement: %s", e)

        # Disconnect and shut down the session
        try:
            await ctx.room.disconnect()
        except Exception as e:
            logger.error("Error disconnecting room: %s", e)

        ctx.shutdown(f"Interview terminated: {reason}")

    async def conclude_interview_flow(feedback: str = ""):
        nonlocal is_terminating
        async with termination_lock:
            if is_terminating:
                return
            is_terminating = True

        logger.info("Concluding interview session cleanly with feedback: %s", feedback)

        # Broadcast conclusion data packet to the room
        await broadcast_data(
            topic="interview_completed",
            payload_dict={
                "type": "interview_completed",
                "status": "completed",
                "feedback": feedback or "Candidate completed technical assessment successfully.",
            },
        )

        # Allow spoken audio and avatar response to finish completely
        await asyncio.sleep(5.0)

        try:
            await ctx.room.disconnect()
        except Exception as e:
            logger.error("Error disconnecting room: %s", e)

        ctx.shutdown("Interview completed successfully.")

    async def handle_proctoring_event(event_type: str, reason: str = "") -> None:
        """Central real-time proctoring and anti-cheating state machine."""
        nonlocal warning_count, last_lighting_warn_time, last_noise_warn_time, last_multi_people_warn_time, last_multi_voice_warn_time, last_device_warn_time, last_screen_warn_time
        if is_terminating:
            return

        # Check configured proctoring settings (master toggle and feature switches)
        proctoring_cfg = candidate_info.get("proctoringSettings") or candidate_info.get("interviewSettings") or {}
        if proctoring_cfg.get("enableProctoring") is False:
            return

        now = asyncio.get_event_loop().time()
        evt = (event_type or "").strip().lower()

        if evt in ["face_not_visible", "poor_lighting", "low_lighting", "face_missing"] and proctoring_cfg.get("faceDetection") is False:
            return
        if evt in ["multiple_people", "multiple_faces", "extra_person"] and proctoring_cfg.get("multiplePersonDetection") is False:
            return
        if evt in ["tab_switch", "window_blur", "screen_switch"] and proctoring_cfg.get("tabSwitchDetection") is False:
            return
        if evt in ["fullscreen_exit"] and proctoring_cfg.get("fullScreenMonitoring") is False:
            return

        # -------------------------------------------------------------
        # 1. Non-Penalizing Guidance Notices (0 Warnings Added)
        # -------------------------------------------------------------
        # A. Face Visibility & Poor Lighting
        if evt in ["face_not_visible", "poor_lighting", "low_lighting", "face_missing"]:
            if now - last_lighting_warn_time < 15.0:
                return  # Cooldown debounce
            last_lighting_warn_time = now

            logger.info("Face visibility/lighting notification triggered: %s", evt)
            notice_text = reason or "Your face is not clearly visible. Please adjust your position or lighting."
            sync_backend_violation(
                link_code=link_code,
                violation_type=evt,
                details=notice_text,
                severity="notice",
                warning_number=0,
                candidate_name=candidate_name,
                candidate_email=candidate_email,
            )

            await broadcast_data(
                topic="proctoring_notice",
                payload_dict={
                    "type": "proctoring_notice",
                    "violationType": evt,
                    "message": notice_text,
                    "timestamp": now,
                },
            )

            try:
                await session.generate_reply(
                    instructions=(
                        f"Politely inform {candidate_name}: 'Your face is not clearly visible. Please adjust your position or lighting.' "
                        "Do not ask questions or say anything else. Keep it to this exact 1-sentence prompt."
                    )
                )
            except Exception as e:
                logger.debug("Error generating lighting reply: %s", e)
            return

        # B. Excessive Background Noise (Ask candidate to move to a quieter place; NO WARNING)
        if evt in ["background_noise", "excessive_noise", "high_noise"]:
            if now - last_noise_warn_time < 20.0:
                return  # Cooldown debounce
            last_noise_warn_time = now

            logger.info("Excessive background noise notification triggered: %s", evt)
            noise_text = "There is too much background noise. Please move to a quieter place so that I can clearly hear your responses."
            sync_backend_violation(
                link_code=link_code,
                violation_type="background_noise",
                details=noise_text,
                severity="notice",
                warning_number=0,
                candidate_name=candidate_name,
                candidate_email=candidate_email,
            )

            await broadcast_data(
                topic="proctoring_notice",
                payload_dict={
                    "type": "proctoring_notice",
                    "violationType": "background_noise",
                    "message": noise_text,
                    "timestamp": now,
                },
            )

            try:
                await session.generate_reply(
                    instructions=(
                        f"Politely say to {candidate_name}: 'There is too much background noise. Please move to a quieter place so that I can clearly hear your responses.' "
                        "Do not say anything else or ask questions. Keep strictly to this 1 concise sentence."
                    )
                )
            except Exception as e:
                logger.debug("Error generating background noise reply: %s", e)
            return

        # -------------------------------------------------------------
        # 2. Valid Anti-Cheating Violations (Centralized 3-Warning Counter)
        # -------------------------------------------------------------
        # Check event-specific cooldowns to prevent double-firing
        if evt in ["multiple_people", "multiple_faces", "extra_person"]:
            if now - last_multi_people_warn_time < 10.0:
                return
            last_multi_people_warn_time = now
        elif evt in ["multiple_voices", "secondary_speaker", "extra_voice"]:
            if now - last_multi_voice_warn_time < 10.0:
                return
            last_multi_voice_warn_time = now
        elif evt in ["phone_detected", "mobile_phone"]:
            if now - last_device_warn_time < 12.0:
                return
            last_device_warn_time = now
        else:
            if now - last_screen_warn_time < 8.0:
                return
            last_screen_warn_time = now

        # Sync with backend centralized violation database
        res = sync_backend_violation(
            link_code=link_code,
            violation_type=evt,
            details=reason,
            severity="warning",
            warning_number=warning_count + 1,
            candidate_name=candidate_name,
            candidate_email=candidate_email,
        )

        should_terminate = res.get("terminate", False)
        server_warning_count = res.get("warningCount")
        if server_warning_count is not None:
            warning_count = server_warning_count
        else:
            warning_count += 1

        logger.warning(
            "Anti-cheating violation '%s' registered. Warning %d of %d (Terminate: %s)",
            evt, warning_count, max_warnings, should_terminate
        )

        # Anti-cheating system issues warnings when cheating is caught; interview continues running as it is
        verbal_prompt = res.get("verbalPrompt")
        if not verbal_prompt:
            if evt in ["multiple_voices", "secondary_speaker", "extra_voice"]:
                verbal_prompt = f"Warning {warning_count}: Another voice has been detected speaking near you. Please ensure you are alone in a quiet room."
            elif evt in ["phone_detected", "mobile_phone"]:
                verbal_prompt = f"Warning {warning_count}: A mobile phone was detected in camera view. Mobile phones must be kept away from the camera during the interview."
            elif evt in ["multiple_people", "multiple_faces", "extra_person"]:
                verbal_prompt = f"Warning {warning_count}: Multiple people have been detected in your camera view. Only you are permitted during this interview."
            elif evt in ["tab_switch", "window_blur", "screen_switch", "fullscreen_exit"]:
                verbal_prompt = f"Warning {warning_count}: You switched away from the active interview window. Please stay on the interview screen."
            else:
                verbal_prompt = f"Warning {warning_count}: An integrity policy violation was detected. Please ensure full compliance."

        display_msg = res.get("message") or f"Warning {warning_count}: {evt.replace('_', ' ').capitalize()}"

        await broadcast_data(
            topic="proctoring_warning",
            payload_dict={
                "type": "proctoring_warning",
                "violationType": evt,
                "warningCount": warning_count,
                "maxWarnings": max_warnings,
                "reason": display_msg,
                "verbalPrompt": verbal_prompt,
                "timestamp": now,
            },
        )

        try:
            await session.generate_reply(
                instructions=(
                    f"Firmly state to {candidate_name}: '{verbal_prompt}' "
                    "Keep it strictly to this 1 concise sentence. Do not ask questions or say anything else."
                )
            )
        except Exception as e:
            logger.debug("Error generating proctoring warning speech reply: %s", e)

    # Create Assistant agent with candidate-customized instructions, termination and conclusion callbacks
    agent = Assistant(
        candidate_info=candidate_info,
        on_terminate=terminate_interview_flow,
        on_conclude=conclude_interview_flow,
    )

    # Monitor screen sharing track events to detect screen/window switches
    @ctx.room.on("track_published")
    def on_track_published(publication: rtc.RemoteTrackPublication, participant: rtc.RemoteParticipant):
        nonlocal active_screenshare_sid, has_shared_screen
        if publication.source == rtc.TrackSource.SOURCE_SCREENSHARE:
            logger.info("Screen share track published: %s by %s", publication.sid, participant.identity)
            if has_shared_screen and active_screenshare_sid and active_screenshare_sid != publication.sid:
                # Candidate switched screen share to a different window or display
                logger.warning("Screen switch detected: new screen share track published while another was active.")
                run_task(
                    handle_proctoring_event(
                        "screen_switch", "Candidate switched screen share to a different screen or window."
                    )
                )
            active_screenshare_sid = publication.sid
            has_shared_screen = True

    @ctx.room.on("track_unpublished")
    def on_track_unpublished(publication: rtc.RemoteTrackPublication, participant: rtc.RemoteParticipant):
        nonlocal active_screenshare_sid, has_shared_screen
        if publication.source == rtc.TrackSource.SOURCE_SCREENSHARE:
            logger.info("Screen share track unpublished: %s by %s", publication.sid, participant.identity)
            if has_shared_screen and not is_terminating:
                # Candidate stopped or interrupted screen sharing mid-interview
                logger.warning("Screen share stopped or switched during the interview.")
                run_task(
                    handle_proctoring_event(
                        "screen_switch", "Candidate stopped or changed screen sharing during the interview."
                    )
                )

    # Listen to frontend data messages (e.g., face visibility, multiple people, multiple voices, tab switch)
    @ctx.room.on("data_received")
    def on_data_received(data_packet: rtc.DataPacket):
        topic = (data_packet.topic or "").strip().lower()
        payload_str = ""
        with contextlib.suppress(Exception):
            payload_str = data_packet.data.decode("utf-8").strip()

        logger.info("Received data packet topic='%s', payload='%s'", topic, payload_str)

        event_name = topic
        event_reason = ""

        if payload_str:
            with contextlib.suppress(Exception):
                payload_json = json.loads(payload_str)
                if isinstance(payload_json, dict):
                    extracted_type = str(
                        payload_json.get("type")
                        or payload_json.get("event")
                        or payload_json.get("violationType")
                        or payload_json.get("action")
                        or ""
                    ).strip().lower()
                    if extracted_type:
                        event_name = extracted_type
                    event_reason = str(
                        payload_json.get("reason")
                        or payload_json.get("details")
                        or payload_json.get("message")
                        or ""
                    )

        if event_name:
            run_task(handle_proctoring_event(event_name, event_reason))

    # Join the room and connect to the user first
    await ctx.connect()

    # Start the session with camera video input enabled for candidate vision & screen share
    await session.start(
        agent=agent,
        room=ctx.room,
        room_options=room_io.RoomOptions(
            video_input=True,
        ),
    )

    # Start the avatar stream concurrently so it doesn't delay initial speech/greeting
    bey_key = os.getenv("BEY_API_KEY")
    bey_avatar_id = os.getenv("BEY_AVATAR_ID")
    if ctx.room.name != "console" and bey_key and bey_avatar_id:
        async def start_avatar_stream():
            try:
                avatar = bey.AvatarSession(
                    api_key=bey_key,
                    avatar_id=bey_avatar_id,
                )
                await avatar.start(session, ctx.room)
                logger.info("Beyond Avatar video stream started successfully.")
            except Exception as e:
                logger.error("Beyond Avatar stream notice (continuing in voice mode): %s", e)

        run_task(start_avatar_stream())
    else:
        logger.info("Avatar video streaming is disabled or credentials not set. Running in voice mode.")

    # Immediately initiate the personalized interview greeting
    skills_intro = f" with strong expertise in {', '.join(candidate_skills[:3])}" if candidate_skills else ""
    first_proj_title = ""
    if candidate_projects:
        first_proj = candidate_projects[0]
        first_proj_title = first_proj.get("title") if isinstance(first_proj, dict) else str(first_proj)

    proj_mention = f" and your featured projects including {first_proj_title}" if first_proj_title else ""

    try:
        await session.generate_reply(
            instructions=(
                f"Greet {candidate_name} warmly and politely by name. "
                f"Introduce yourself as Ava, their AI Technical Interviewer at {candidate_company} for the {candidate_role} position. "
                f"Ask {candidate_name} how they are doing today. "
                f"Do NOT ask technical questions or ask for their background yet. "
                f"Keep this greeting to 2 concise sentences, and pause completely to let {candidate_name} answer."
            )
        )
    except Exception as e:
        logger.error("Failed to generate initial greeting: %s", e)


if __name__ == "__main__":
    cli.run_app(server)
