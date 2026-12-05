import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { rub } from "../api";
import type { T } from "../i18n";
import type { TeamRun } from "../teams/engine";
import type { Agent, PlanItem, Question, RunMsg, SubtaskStatus } from "../teams/types";
import { Orb } from "./Orb";
import { LiveActivity } from "./LiveActivity";
import { IconArrow, IconStop } from "./Icons";

type Tab = "chat" | "map" | "kanban";

function useRun(run: TeamRun) {
  const [, force] = useReducer((x: number) => x + 1, 0);
  useEffect(() => run.subscribe(force), [run]);
}

const Md = ({ text }: { text: string }) => (
  <div className="md"><ReactMarkdown remarkPlugins={[remarkGfm]}>{text}</ReactMarkdown></div>
);

export function RunView({ t, run, title }: { t: T; run: TeamRun; title: string }) {
  useRun(run);
  const [tab, setTab] = useState<Tab>("map");
  const [text, setText] = useState("");
  const [to, setTo] = useState("all");
  const team = run.team;
  const active = run.status === "running" || run.status === "paused" || run.status === "waiting";
  const agentById = (id: string | null) => team.agents.find((a) => a.id === id);

  const send = () => {
    if (!text.trim()) return;
    run.sendNote(text.trim(), to);
    setText("");
  };

  const statusClass = run.status === "error" ? "err" : run.status === "waiting" ? "warn" : run.status === "done" ? "ok" : "";

  return (
    <>
      <div className="chathead">
        <div style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
          <h1 title={title}>{title}</h1>
          <span className="small">{team.name} · {t(`scheme_${team.scheme}`)}</span>
        </div>
        <span className="spacer" />
        <div className="tabs" role="tablist" aria-label={t("view_map")}>
          {(["chat", "map", "kanban"] as Tab[]).map((x) => (
            <button key={x} role="tab" aria-selected={tab === x} className={tab === x ? "on" : ""} onClick={() => setTab(x)}>{t(`view_${x}`)}</button>
          ))}
        </div>
        <span className={"pill " + statusClass}>{t(`status_${run.status}`)}</span>
        <span className="pill">{rub(run.totalCost)}{team.budgetRub > 0 ? ` / ${rub(team.budgetRub)}` : ""}</span>
        {active && (run.status === "paused"
          ? <button className="btn" onClick={() => run.resume()}>{t("resume")}</button>
          : <button className="btn" onClick={() => run.pause()} disabled={run.status === "waiting"}>{t("pause")}</button>)}
        {active && <button className="btn danger" onClick={() => run.stop()}><IconStop /> {t("stop")}</button>}
      </div>

      <div className="run-body">
        <section className={"run-feed" + (tab === "chat" ? " wide" : "")} aria-label={t("view_chat")}>
          <Feed t={t} run={run} agentById={agentById} />
          <div className="footer" style={{ padding: "10px 16px 16px" }}>
            <div className="row" style={{ gap: 6, marginBottom: 8 }}>
              <button className={"chip" + (to === "all" ? " on" : "")} onClick={() => setTo("all")}>{t("toAll")}</button>
              <label className="visually-hidden" htmlFor="to-agent">{t("agents")}</label>
              <select id="to-agent" className="input" style={{ width: "auto", minHeight: 36 }} value={to === "all" ? "" : to}
                onChange={(e) => setTo(e.target.value || "all")}>
                <option value="">{t("toAgent", { name: "…" })}</option>
                {team.agents.map((a) => <option key={a.id} value={a.id}>{t("toAgent", { name: a.name })}</option>)}
              </select>
            </div>
            <div className="composer">
              <label htmlFor="note" className="visually-hidden">{t("notePh")}</label>
              <textarea id="note" rows={1} placeholder={active ? t("notePh") : t("followPh")} value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }} />
              <button className="btn accent" aria-label={t("send")} onClick={send} disabled={!text.trim()}><IconArrow /></button>
            </div>
          </div>
        </section>

        {tab !== "chat" && (
          <section className="run-center" aria-label={t(`view_${tab}`)}>
            {tab === "map" ? <TeamMap t={t} run={run} /> : <Kanban t={t} run={run} agentById={agentById} />}
          </section>
        )}

        <aside className="run-side">
          {run.pendingQuestions && <Questions t={t} qs={run.pendingQuestions} asker={run.lead} onAnswer={(a) => run.answerQuestions(a)} />}
          {run.pendingPlan && <PlanCard t={t} plan={run.pendingPlan} onApprove={(p) => run.approvePlan(p)} />}
          <div className="card">
            <h2>{t("costByAgent")}</h2>
            {team.agents.map((a) => (
              <div key={a.id} className="row" style={{ flexWrap: "nowrap" }}>
                <Orb color={a.color} size={14} />
                <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{a.name}</span>
                <span className="small">{run.modelFor(a).model.split("/").pop()}</span>
                <span>{rub(run.costByAgent[a.id] ?? 0)}</span>
              </div>
            ))}
          </div>
        </aside>
      </div>
    </>
  );
}

function Feed({ t, run, agentById }: { t: T; run: TeamRun; agentById: (id: string | null) => Agent | undefined }) {
  const bottom = useRef<HTMLDivElement>(null);
  const visible = run.messages.filter((m) => !(m.kind === "system" && !m.error));
  const liveCount = Object.values(run.live).reduce((s, x) => s + x.length, 0) + Object.values(run.activity).reduce((s, x) => s + x.length, 0);
  const ids = [...new Set([...Object.keys(run.activity), ...Object.keys(run.live)])];
  useEffect(() => { bottom.current?.scrollIntoView({ block: "end" }); }, [visible.length, liveCount]);

  return (
    <div className="scroll">
      <div className="messages" style={{ padding: "18px 16px" }}>
        {visible.map((m) => <FeedItem key={m.id} t={t} m={m} agent={agentById(m.agent_id)} />)}
        {ids.map((id) => {
          const txt = run.live[id] ?? "";
          const act = run.activity[id];
          const a = agentById(id);
          return (
            <div className="msg" key={"live" + id}>
              <Orb color={a?.color ?? "#8b7cff"} active />
              <div className="body">
                <span className="who" style={{ color: a?.color }}>{a?.name}</span>
                {act && <LiveActivity text={act} />}
                {txt && <div aria-live="polite"><Md text={txt} /><span className="caret" aria-hidden="true" /></div>}
              </div>
            </div>
          );
        })}
        <div ref={bottom} />
      </div>
    </div>
  );
}

function FeedItem({ t, m, agent }: { t: T; m: RunMsg; agent?: Agent }) {
  const [copied, setCopied] = useState(false);
  if (m.role === "user") {
    const meta = m.meta ? JSON.parse(m.meta) as { toName?: string | null } : null;
    return (
      <div className="msg user">
        <div className="bubble">
          {meta?.toName && <div className="small" style={{ marginBottom: 4 }}>→ {meta.toName}</div>}
          {m.content}
        </div>
      </div>
    );
  }
  if (m.kind === "system") return <div className="err small">{t("errorWord")}: {m.content}</div>;
  const meta = m.meta ? (() => { try { return JSON.parse(m.meta!); } catch { return null; } })() : null;
  const label = m.kind === "plan" ? t("plan") : m.kind === "review" ? t("review") : m.kind === "result" ? t("result") : m.kind === "question" ? t("asks", { name: "" }).trim() : meta?.title;
  return (
    <div className={"msg" + (m.kind === "result" ? " result" : "")}>
      <Orb color={agent?.color ?? "#8b7cff"} />
      <div className="body">
        <span className="who" style={{ color: agent?.color }}>{agent?.name}{label ? ` · ${label}` : ""}</span>
        {m.kind === "question" && Array.isArray(meta)
          ? <ul style={{ margin: 0, paddingLeft: 18 }}>{(meta as Question[]).map((q, i) => <li key={i}>{q.q}</li>)}</ul>
          : <Md text={m.content} />}
        <span className="meta">
          {m.prompt_tokens != null && <>{m.prompt_tokens} → {m.completion_tokens} {t("tokens")} · </>}
          {m.cost_rub != null && rub(m.cost_rub)}
          {m.kind === "result" && (
            <button className="linkbtn" onClick={() => { navigator.clipboard.writeText(m.content); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>
              {copied ? t("copied") : t("copy")}
            </button>
          )}
        </span>
      </div>
    </div>
  );
}

function Questions({ t, qs, asker, onAnswer }: { t: T; qs: Question[]; asker: Agent; onAnswer: (a: string[]) => void }) {
  const [ans, setAns] = useState<string[]>(qs.map(() => ""));
  const set = (i: number, v: string) => setAns((a) => a.map((x, j) => (j === i ? v : x)));
  return (
    <div className="card attention">
      <h2 style={{ color: "var(--warn)" }}>{t("asks", { name: asker.name })}</h2>
      {qs.map((q, i) => (
        <div key={i} className="field">
          <span style={{ fontWeight: 500 }}>{q.q}</span>
          {q.options.map((o) => (
            <button key={o} className={"option" + (ans[i] === o ? " on" : "")} aria-pressed={ans[i] === o} onClick={() => set(i, o)}>{o}</button>
          ))}
          <label className="visually-hidden" htmlFor={"own" + i}>{t("ownAnswer")}</label>
          <input id={"own" + i} className="input" placeholder={t("ownAnswer")} value={q.options.includes(ans[i]) ? "" : ans[i]} onChange={(e) => set(i, e.target.value)} />
        </div>
      ))}
      <button className="btn accent" onClick={() => onAnswer(ans)}>{t("sendAnswers")}</button>
    </div>
  );
}

function PlanCard({ t, plan, onApprove }: { t: T; plan: PlanItem[]; onApprove: (p: PlanItem[] | null) => void }) {
  const [items, setItems] = useState(plan);
  const remove = (i: number) =>
    setItems((list) => list.filter((_, j) => j !== i).map((p) => ({
      ...p, dependsOn: p.dependsOn.filter((d) => d !== i).map((d) => (d > i ? d - 1 : d)),
    })));
  return (
    <div className="card attention">
      <h2 style={{ color: "var(--warn)" }}>{t("plan")}</h2>
      <ol style={{ margin: 0, paddingLeft: 20, display: "flex", flexDirection: "column", gap: 8 }}>
        {items.map((p, i) => (
          <li key={i}>
            <div className="row" style={{ flexWrap: "nowrap", alignItems: "flex-start" }}>
              <div style={{ flex: 1 }}>
                <strong>{p.title}</strong> <span className="small">— {p.assignee}</span>
                <div className="small">{p.instructions}</div>
              </div>
              {items.length > 1 && <button className="linkbtn" aria-label={`${t("removeStep")}: ${p.title}`} onClick={() => remove(i)}>✕</button>}
            </div>
          </li>
        ))}
      </ol>
      <div className="row">
        <button className="btn" onClick={() => onApprove(null)}>{t("rejectPlan")}</button>
        <span className="spacer" />
        <button className="btn accent" onClick={() => onApprove(items)}>{t("approvePlan")}</button>
      </div>
    </div>
  );
}

function TeamMap({ t, run }: { t: T; run: TeamRun }) {
  const lead = run.lead;
  const others = run.team.agents.filter((a) => a.id !== lead.id);
  const now = Date.now();
  const recent = useMemo(() => new Set(run.flows.filter((f) => now - f.at < 4000).map((f) => f.to)), [run.flows, now]);
  const node = (a: Agent, big = false) => {
    const st = run.agentState[a.id] ?? "idle";
    const busy = st === "thinking" || st === "writing";
    return (
      <div className={"node" + (busy ? " busy" : "") + (big ? " big" : "")} style={{ ["--c" as string]: a.color }}>
        <Orb color={a.color} size={big ? 44 : 36} active={busy} />
        <strong>{a.name}</strong>
        <span className="small">{run.modelFor(a).model.split("/").pop()}</span>
        <span className={"state " + st}>{t(`ag_${st}`)}</span>
      </div>
    );
  };
  return (
    <div className="map">
      {node(lead, true)}
      <div className="trunk" aria-hidden="true" />
      <div className="branch" aria-hidden="true" style={{ width: `${Math.max(1, others.length - 1) / Math.max(1, others.length) * 100}%` }} />
      <div className="leaves" style={{ gridTemplateColumns: `repeat(${Math.max(1, others.length)}, minmax(0, 1fr))` }}>
        {others.map((a) => {
          const st = run.agentState[a.id];
          const flowing = recent.has(a.id) || st === "thinking";
          return (
            <div key={a.id} className="leaf">
              <div className={"stem" + (flowing ? " flow" : "")} aria-hidden="true" style={{ ["--c" as string]: a.color }}><span /></div>
              {node(a)}
            </div>
          );
        })}
      </div>
      <div className="small" style={{ marginTop: "auto", textAlign: "center" }}>
        {run.subtasks.filter((s) => s.status === "done").length} / {run.subtasks.length || "—"} · {t(`status_${run.status}`)}
      </div>
    </div>
  );
}

function Kanban({ t, run, agentById }: { t: T; run: TeamRun; agentById: (id: string | null) => Agent | undefined }) {
  const cols: { key: SubtaskStatus[]; title: string }[] = [
    { key: ["queued"], title: t("st_queued") },
    { key: ["running"], title: t("st_running") },
    { key: ["review"], title: t("st_review") },
    { key: ["done", "failed"], title: t("st_done") },
  ];
  return (
    <div className="kanban">
      {cols.map((c) => (
        <div key={c.title} className="kcol">
          <h2>{c.title}</h2>
          {run.subtasks.filter((s) => c.key.includes(s.status)).map((s) => {
            const a = agentById(s.assignee);
            return (
              <div key={s.id} className={"kcard" + (s.status === "failed" ? " failed" : "")}>
                <span className="row" style={{ flexWrap: "nowrap", gap: 8 }}><Orb color={a?.color ?? "#8d93ad"} size={10} /> {s.title}</span>
                <span className="small">{a?.name ?? "—"}{s.cost_rub ? ` · ${rub(s.cost_rub)}` : ""}{s.status === "failed" ? ` · ${t("st_failed")}` : ""}</span>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
