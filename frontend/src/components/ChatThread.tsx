import { useEffect, useRef, useState } from 'react';
import { CONDITIONS } from '../conditions';
import QuestionStage from './QuestionStage';
import ResultView from './ResultView';
import CaseProgress from './CaseProgress';
import DocumentPreviewModal from './DocumentPreviewModal';
import { EXAMPLE_PROMPTS } from '../conditions';
import { deriveCase } from '../utils/caseState';
import type { AnswerOption, ChatMessage, FollowUpQuestion, Source } from '../types';

interface ChatThreadProps {
  messages: ChatMessage[];
  /** Show the start screen instead of the describe-the-fever screen. */
  showIntro?: boolean;
  onBegin?: () => void;
  isLoading?: boolean;
  /** Reasoning-trace lines received so far for the in-flight message, in order. */
  liveSteps?: string[];
  onAnswer: (option: AnswerOption, question: FollowUpQuestion) => void;
  onPickExample: (text: string) => void;
  onBack: () => void;
  direction: 'forward' | 'back';
  canGoBack: boolean;
  /** Where the finished case's PDF can be downloaded. */
  reportUrl?: string;
}

const PREPARING_MS = 1900;

export default function ChatThread({
  messages, showIntro = false, onBegin, isLoading = false, liveSteps = [], onAnswer, onPickExample, onBack, direction, canGoBack, reportUrl,
}: ChatThreadProps) {
  const [previewSource, setPreviewSource] = useState<Source | null>(null);
  const topRef = useRef<HTMLDivElement>(null);
  const { progress, finished, inCase, last } = deriveCase(messages);

  // Sources that have a local PDF open in the preview; the rest open the official guideline page.
  const openSource = (s: Source) => {
    if (s.file) setPreviewSource(s);
    else if (s.url && /^https?:/i.test(s.url)) window.open(s.url, '_blank', 'noopener,noreferrer');
    else setPreviewSource(s);
  };

  // When the questions end, hold a short "preparing results" screen before the result appears.
  // `wasInCase` is only true if this screen watched the case run, so reopening a finished case
  // shows the result straight away.
  const wasInCase = useRef(false);
  const [, rerender] = useState(0);
  if (inCase) wasInCase.current = true;
  else if (!finished) wasInCase.current = false;
  const preparing = finished && wasInCase.current;

  useEffect(() => {
    if (!preparing) return;
    const t = setTimeout(() => {
      wasInCase.current = false;
      rerender((n) => n + 1);
    }, PREPARING_MS);
    return () => clearTimeout(t);
  }, [preparing]);

  useEffect(() => {
    if (finished && !preparing) topRef.current?.scrollIntoView({ block: 'start' });
  }, [finished, preparing]);

  // ---- start screen ----
  if (showIntro && messages.length === 0 && !isLoading) {
    return (
      <>
        <CaseProgress progress={undefined} />
        <div className="thread thread--welcome">
          <div className="intro">
            <div className="intro-kicker">Acute undifferentiated fever</div>
            <h2>Fever without a clear cause?</h2>
            <p className="intro-lead">
              A short questionnaire can help narrow down what it might be, and which tests are worth asking your doctor about.
            </p>

            <div className="intro-card">
              <h3>What is the AUFI cluster?</h3>
              <p>
                Acute undifferentiated fever (AUFI) is a fever that began recently, usually within the last two weeks,
                with no obvious source such as a chest infection or a skin wound. Early on, many different illnesses look
                alike. In India a group of {CONDITIONS.length} conditions accounts for most of these fevers: malaria, dengue,
                typhoid, scrub and murine typhus, leptospirosis, chikungunya, viral influenza-like illness, hepatitis A and E,
                occult bacteraemia, rheumatic fever and TB.
              </p>
            </div>

            <ol className="intro-steps">
              <li><b>Describe the fever</b><span>In your own words, in a sentence or two.</span></li>
              <li><b>Answer a few questions</b><span>One at a time, with yes, no or not sure. Up to 12.</span></li>
              <li><b>Review the result</b><span>The likely conditions, recommended tests and a report you can download.</span></li>
            </ol>

            <button className="intro-cta" type="button" onClick={onBegin}>
              Take the questionnaire
            </button>
            <p className="intro-note">
              Based on ICMR and MoHFW guidelines. Nothing is saved after you close the session. This is decision support,
              not a diagnosis.
            </p>
          </div>
        </div>
      </>
    );
  }

  // ---- welcome ----
  if (messages.length === 0 && !isLoading) {
    return (
      <>
        <CaseProgress progress={undefined} />
        <div className="thread thread--welcome">
          <div className="empty">
            <h2>Describe the fever in your own words.</h2>
            <p>
              I'll ask one follow-up question at a time, each chosen to rule out as many of the
              11 conditions as possible, then explain the likely ones from ICMR and MoHFW guidelines.
            </p>
            <div className="example-list">
              {EXAMPLE_PROMPTS.map((p, i) => (
                <button
                  key={p}
                  className="example-btn"
                  style={{ animationDelay: `${0.12 * i + 0.1}s` }}
                  onClick={() => onPickExample(p)}
                  type="button"
                >
                  <span className="example-n">{i + 1}</span>
                  {p}
                </button>
              ))}
            </div>
          </div>
        </div>
      </>
    );
  }

  // ---- a short pause between the last answer and the result ----
  if (preparing) {
    return (
      <div className="thread thread--welcome" role="status" aria-live="polite">
        <div className="preparing">
          <div className="preparing-ring" aria-hidden="true" />
          <h2>Preparing your results</h2>
          <p>Ranking the likely conditions and matching the recommended tests.</p>
        </div>
      </div>
    );
  }

  // ---- questions: one fixed screen, content swapped in place ----
  if (inCase || (isLoading && messages.length === 0)) {
    const question = last?.role === 'ai' ? last.question : null;
    return (
      <QuestionStage
        question={question}
        message={last?.role === 'ai' && !question ? last.text : undefined}
        progress={progress}
        isLoading={isLoading}
        liveSteps={liveSteps}
        direction={direction}
        canGoBack={canGoBack}
        onAnswer={onAnswer}
        onBack={onBack}
      />
    );
  }

  // ---- result: summary, buttons for tests / other conditions / PDF, and questions about the condition ----
  const finalIdx = Math.max(0, messages.findIndex((m) => m.role === 'ai' && m.progress?.stopReason));
  const result = messages[finalIdx];
  const qa: { question: string; answer?: ChatMessage }[] = [];
  messages.slice(finalIdx + 1).forEach((m, i, arr) => {
    if (m.role === 'user') qa.push({ question: m.text, answer: arr[i + 1]?.role === 'ai' ? arr[i + 1] : undefined });
  });

  return (
    <>
      <ResultView
        result={result}
        qa={qa}
        isLoading={isLoading}
        liveSteps={liveSteps}
        reportUrl={reportUrl}
        onOpenSource={openSource}
      />
      {previewSource && (
        <DocumentPreviewModal
          filename={previewSource.file ?? previewSource.title}
          location={previewSource.location}
          highlight={previewSource.snippet}
          onClose={() => setPreviewSource(null)}
        />
      )}
    </>
  );
}
