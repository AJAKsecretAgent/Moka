"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

type Bubble =
  | { id: string; from: "me" | "moka"; text: string }
  | { id: string; from: "group"; name: string; members: string[]; opener: string; poll: string[] }
  | { id: string; from: "note"; text: string };

type BrainResponse = {
  replies?: string[];
  simulated?: Array<
    | { type: "group_created"; groupName: string; members: string[]; opener: string; poll: string[] }
    | { type: "message_to_other"; to: string; text: string }
    | { type: "enrich_started"; runId: string }
    | { type: "enrich_failed"; reason: string }
  >;
  step?: string;
  cursor?: number;
  error?: string;
};

const SUGGESTIONS: Record<string, string[]> = {
  new: ["START"],
  asked_kind: ["I'm an engineer looking to get hired", "Founder, looking for a cofounder", "Designer, here for coffee"],
  asked_vibe: ["abbab", "baaab", "skip"],
  asked_vibe_again: ["abbab", "skip"],
  asked_pitch: ["Mission, San Francisco", "example.com, Palo Alto", "skip"],
  asked_oneliner: ["rust and infra, mostly gpu schedulers"],
  ready: ["yes", "coffee with a founder near me this week", "my card", "vibe check", "login"],
};

/** Moka's own links (the personality card, the sign-in link) are clickable; nothing else is. */
function withLinks(text: string): ReactNode {
  const parts = text.split(/(https?:\/\/\S+\/(?:card|login)\/[\w.-]+)/);
  return parts.map((part, i) =>
    i % 2 === 1 ? (
      <a key={i} href={part} target="_blank" rel="noopener noreferrer" className="bubble-link">
        {part.includes("/login/") ? "sign in" : "your card"}
      </a>
    ) : (
      part
    ),
  );
}

function newSessionId(): string {
  return crypto.randomUUID().replace(/-/g, "");
}

let bubbleSeq = 0;
const nextId = () => `b${++bubbleSeq}`;

// The session id lives in localStorage; read it as an external store so the
// server render (no storage) and the client agree.
const SESSION_KEY = "moka-session";
function subscribeSession(onChange: () => void) {
  window.addEventListener("storage", onChange);
  return () => window.removeEventListener("storage", onChange);
}
function readSession(): string {
  const stored = localStorage.getItem(SESSION_KEY);
  if (stored && /^[A-Za-z0-9_-]{8,64}$/.test(stored)) return stored;
  const id = newSessionId();
  localStorage.setItem(SESSION_KEY, id);
  return id;
}
function writeSession(id: string) {
  localStorage.setItem(SESSION_KEY, id);
  window.dispatchEvent(new StorageEvent("storage", { key: SESSION_KEY }));
}

export function Tester() {
  const sessionId = useSyncExternalStore(subscribeSession, readSession, () => null);
  const [bubbles, setBubbles] = useState<Bubble[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState("new");
  const [votes, setVotes] = useState<Record<string, number>>({});
  const cursor = useRef(0);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" });
  }, [bubbles, busy]);

  // While Luxor reads the site, the "Got it" message arrives later: poll for it.
  useEffect(() => {
    if (!sessionId || step !== "enriching") return;
    const timer = setInterval(async () => {
      const response = await fetch(`/api/brain?sessionId=${sessionId}&after=${cursor.current}`);
      if (!response.ok) return;
      const data = (await response.json()) as { messages: Array<{ id: number; text: string }>; cursor: number; step: string };
      cursor.current = Math.max(cursor.current, data.cursor);
      if (data.messages.length) {
        setBubbles((list) => [...list, ...data.messages.map((m) => ({ id: nextId(), from: "moka" as const, text: m.text }))]);
      }
      setStep(data.step);
    }, 4000);
    return () => clearInterval(timer);
  }, [sessionId, step]);

  const send = useCallback(
    async (message: string) => {
      const body = message.trim();
      if (!body || !sessionId || busy) return;
      setText("");
      setBusy(true);
      setBubbles((list) => [...list, { id: nextId(), from: "me", text: body }]);
      try {
        const response = await fetch("/api/brain", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sessionId, text: body }),
        });
        const data = (await response.json()) as BrainResponse;
        if (!response.ok) {
          setBubbles((list) => [...list, { id: nextId(), from: "note", text: data.error ?? `Error ${response.status}` }]);
          return;
        }
        cursor.current = Math.max(cursor.current, data.cursor ?? 0);
        if (data.step) setStep(data.step);
        const added: Bubble[] = (data.replies ?? []).map((reply) => ({ id: nextId(), from: "moka", text: reply }));
        for (const event of data.simulated ?? []) {
          if (event.type === "group_created") {
            added.push({ id: nextId(), from: "group", name: event.groupName, members: event.members, opener: event.opener, poll: event.poll });
          } else if (event.type === "message_to_other") {
            added.push({ id: nextId(), from: "note", text: `Simulated: Moka texts ${event.to}: “${event.text}”` });
          } else if (event.type === "enrich_started") {
            added.push({ id: nextId(), from: "note", text: "A Luxor sandbox is reading the site. Watch the runs panel." });
          }
        }
        setBubbles((list) => [...list, ...added]);
      } catch {
        setBubbles((list) => [...list, { id: nextId(), from: "note", text: "Network error. Try again." }]);
      } finally {
        setBusy(false);
      }
    },
    [busy, sessionId],
  );

  function reset() {
    writeSession(newSessionId());
    setBubbles([]);
    setStep("new");
    setVotes({});
    cursor.current = 0;
  }

  return (
    <div className="phone" aria-label="Browser tester">
      <div className="phone-bar">
        <span className="phone-dot" aria-hidden />
        <div>
          <strong>Moka</strong>
          <span className="phone-sub">browser tester · demo profiles · nothing is texted</span>
        </div>
        <button type="button" className="ghost" onClick={reset}>
          Restart
        </button>
      </div>

      <div className="thread" ref={scroller} aria-live="polite">
        {bubbles.length === 0 && (
          <p className="thread-empty">Same brain as the iMessage line. Say START to begin; it takes about five messages to get an intro.</p>
        )}
        {bubbles.map((bubble) => {
          if (bubble.from === "group") {
            return (
              <div key={bubble.id} className="group-card">
                <div className="group-head">
                  <span className="group-name">{bubble.name}</span>
                  <span className="group-members">{["Moka", ...bubble.members].join(" · ")}</span>
                </div>
                <p className="bubble moka">{bubble.opener}</p>
                <div className="poll" role="group" aria-label="Where to meet">
                  {bubble.poll.map((option) => (
                    <button
                      type="button"
                      key={option}
                      className={votes[bubble.id] === bubble.poll.indexOf(option) ? "poll-option voted" : "poll-option"}
                      onClick={() => setVotes((v) => ({ ...v, [bubble.id]: bubble.poll.indexOf(option) }))}
                    >
                      {option}
                    </button>
                  ))}
                </div>
              </div>
            );
          }
          if (bubble.from === "note") return <p key={bubble.id} className="note">{bubble.text}</p>;
          return (
            <p key={bubble.id} className={`bubble ${bubble.from}`}>
              {withLinks(bubble.text)}
            </p>
          );
        })}
        {busy && <p className="bubble moka typing" aria-label="Moka is typing"><span /><span /><span /></p>}
      </div>

      <div className="chips">
        {(SUGGESTIONS[step] ?? []).map((suggestion) => (
          <button type="button" key={suggestion} className="chip" onClick={() => send(suggestion)} disabled={busy || !sessionId}>
            {suggestion}
          </button>
        ))}
      </div>

      <form
        className="composer"
        onSubmit={(event) => {
          event.preventDefault();
          void send(text);
        }}
      >
        <input
          value={text}
          onChange={(event) => setText(event.target.value)}
          maxLength={500}
          placeholder={step === "new" ? "Type START" : "Message"}
          aria-label="Message to Moka"
          disabled={!sessionId}
        />
        <button type="submit" disabled={busy || !text.trim() || !sessionId}>
          Send
        </button>
      </form>
    </div>
  );
}
