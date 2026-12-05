import { useEffect, useMemo, useState } from "react";
import { errText, uid, type Provider } from "../api";
import type { T } from "../i18n";
import type { Prefs } from "../App";
import { teamStore } from "../teams/store";
import { aiBuildTeam, exportTeam, importTeam } from "../teams/io";
import { AGENT_COLORS, type Agent, type AgentKind, type Scheme, type Team } from "../teams/types";
import { ModelPicker } from "./ModelPicker";
import { IconPlus, IconTrash } from "./Icons";
import { Orb } from "./Orb";

interface Props {
  t: T;
  prefs: Prefs;
  providers: Provider[];
  onTeamsChanged: () => void;
}

export function TeamsView({ t, prefs, providers, onTeamsChanged }: Props) {
  const [teams, setTeams] = useState<Team[]>([]);
  const [draft, setDraft] = useState<Team | null>(null);
  const [agentId, setAgentId] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [aiOpen, setAiOpen] = useState(false);
  const [aiText, setAiText] = useState("");
  const [busy, setBusy] = useState(false);

  const reload = async (selectId?: string) => {
    const list = await teamStore.list();
    setTeams(list);
    const pick = list.find((x) => x.id === (selectId ?? draft?.id)) ?? list[0];
    if (pick) select(pick);
  };
  useEffect(() => { reload(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  function select(team: Team) {
    const copy = structuredClone(team);
    setDraft(copy);
    setAgentId(copy.agents[0]?.id ?? null);
    setDirty(false);
    setNote(null);
  }

  const patch = (p: Partial<Team>) => { if (draft) { setDraft({ ...draft, ...p }); setDirty(true); } };
  const agent = useMemo(() => draft?.agents.find((a) => a.id === agentId) ?? null, [draft, agentId]);
  const patchAgent = (p: Partial<Agent>) => {
    if (!draft || !agent) return;
    patch({ agents: draft.agents.map((a) => (a.id === agent.id ? { ...a, ...p } : a)) });
  };

  const run = async (fn: () => Promise<void>) => {
    setNote(null);
    setBusy(true);
    try { await fn(); } catch (e) { setNote({ ok: false, text: errText(e) }); } finally { setBusy(false); }
  };

  const save = () => run(async () => {
    if (!draft) return;
    await teamStore.save(draft);
    setDirty(false);
    setNote({ ok: true, text: t("saved") });
    await reload(draft.id);
    onTeamsChanged();
  });

  const addTeam = (team: Team) => run(async () => {
    await teamStore.save(team);
    await reload(team.id);
    onTeamsChanged();
  });

  const models = { providerId: prefs.providerId, strongModel: prefs.strongModel, cheapModel: prefs.cheapModel };

  if (!draft) return <div className="scroll" />;

  const addAgent = () => {
    const a: Agent = { id: uid(), name: `${t("kind_worker")} ${draft.agents.length + 1}`, role: "", kind: "worker", prompt: "", model: "auto", color: AGENT_COLORS[draft.agents.length % AGENT_COLORS.length] };
    patch({ agents: [...draft.agents, a] });
    setAgentId(a.id);
  };
  const removeAgent = (id: string) => {
    if (draft.agents.length <= 1) return;
    const rest = draft.agents.filter((a) => a.id !== id);
    patch({ agents: rest });
    setAgentId(rest[0].id);
  };
  const moveAgent = (id: string, dir: -1 | 1) => {
    const i = draft.agents.findIndex((a) => a.id === id);
    const j = i + dir;
    if (j < 0 || j >= draft.agents.length) return;
    const list = [...draft.agents];
    [list[i], list[j]] = [list[j], list[i]];
    patch({ agents: list });
  };

  return (
    <div className="scroll">
      <div className="teams">
        <div className="row teams-head">
          <label className="visually-hidden" htmlFor="team-sel">{t("team")}</label>
          <select id="team-sel" className="input" style={{ width: 280 }} value={draft.id}
            onChange={(e) => { const x = teams.find((tm) => tm.id === e.target.value); if (x) select(x); }}>
            {teams.map((x) => <option key={x.id} value={x.id}>{x.name}{x.builtin ? ` (${t("template")})` : ""}</option>)}
          </select>
          <button className="btn" onClick={() => addTeam({ ...structuredClone(draft), id: uid(), name: `${draft.name} — ${t("duplicate").toLowerCase()}`, builtin: false })}>{t("duplicate")}</button>
          <button className="btn" onClick={() => addTeam({
            id: uid(), name: t("newTeam"), description: "", scheme: "manager", quality: "none", parallel: 5, rounds: 2, askClarify: true, planApproval: true, budgetRub: 0,
            agents: [
              { id: uid(), name: t("kind_manager"), role: "", kind: "manager", prompt: "", model: "auto", color: AGENT_COLORS[0] },
              { id: uid(), name: t("kind_worker"), role: "", kind: "worker", prompt: "", model: "auto", color: AGENT_COLORS[1] },
            ],
          })}><IconPlus /> {t("newTeam")}</button>
          <button className="btn" onClick={() => setAiOpen((v) => !v)}>{t("aiBuild")}</button>
          <button className="btn" onClick={() => run(async () => { const x = await importTeam(); if (x) await addTeam(x); })}>{t("import")}</button>
          <button className="btn" onClick={() => run(async () => { if (await exportTeam(draft)) setNote({ ok: true, text: t("saved") }); })}>{t("export")}</button>
          <span className="spacer" />
          {!draft.builtin && (
            <button className="iconbtn" aria-label={`${t("delete")}: ${draft.name}`} onClick={() => run(async () => {
              if (!window.confirm(t("confirmDeleteTeam"))) return;
              await teamStore.remove(draft.id);
              await reload("");
              onTeamsChanged();
            })}><IconTrash /></button>
          )}
          <button className="btn accent" onClick={save} disabled={!dirty || busy}>{t("save")}</button>
        </div>

        {aiOpen && (
          <div className="card">
            <label htmlFor="ai-desc" className="label">{t("aiBuildPh")}</label>
            <textarea id="ai-desc" className="input" rows={3} style={{ padding: 12, minHeight: 80 }} value={aiText} onChange={(e) => setAiText(e.target.value)} />
            <div className="row">
              <span className="small">{models.strongModel}</span>
              <span className="spacer" />
              <button className="btn accent" disabled={busy || !aiText.trim()} onClick={() => run(async () => {
                const team = await aiBuildTeam(aiText, models);
                await addTeam(team);
                setAiOpen(false);
                setAiText("");
              })}>{busy ? t("building") : t("aiBuild")}</button>
            </div>
          </div>
        )}
        {note && <span className={"small " + (note.ok ? "ok" : "err")}>{note.text}</span>}

        <div className="teams-body">
          <section className="teams-agents" aria-label={t("agents")}>
            <div className="field">
              <label htmlFor="tname">{t("name")}</label>
              <input id="tname" className="input" value={draft.name} onChange={(e) => patch({ name: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="tdesc">{t("description")}</label>
              <input id="tdesc" className="input" value={draft.description} onChange={(e) => patch({ description: e.target.value })} />
            </div>
            <div className="section-label" style={{ padding: "6px 0 0" }}>{t("agents")}</div>
            {draft.agents.map((a) => (
              <button key={a.id} className={"agent-item" + (a.id === agentId ? " on" : "")} onClick={() => setAgentId(a.id)}>
                <Orb color={a.color} size={34} />
                <span style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
                  <strong>{a.name}</strong>
                  <span className="small">{t(`kind_${a.kind}`)} · {a.model === "auto" ? t("autoModel") : a.model.split("/").pop()}</span>
                </span>
              </button>
            ))}
            <button className="btn" style={{ borderStyle: "dashed" }} onClick={addAgent}><IconPlus /> {t("addAgent")}</button>
          </section>

          {agent && (
            <section className="card teams-form" aria-label={agent.name}>
              <div className="row">
                <Orb color={agent.color} size={56} />
                <div className="row" style={{ gap: 6 }}>
                  {AGENT_COLORS.map((c) => (
                    <button key={c} aria-label={c} aria-pressed={agent.color === c} className={"swatch" + (agent.color === c ? " on" : "")}
                      style={{ background: c, color: c, width: 26, height: 26 }} onClick={() => patchAgent({ color: c })} />
                  ))}
                </div>
                <span className="spacer" />
                <button className="iconbtn" aria-label="↑" onClick={() => moveAgent(agent.id, -1)}>↑</button>
                <button className="iconbtn" aria-label="↓" onClick={() => moveAgent(agent.id, 1)}>↓</button>
                <button className="iconbtn" aria-label={`${t("delete")}: ${agent.name}`} disabled={draft.agents.length <= 1} onClick={() => removeAgent(agent.id)}><IconTrash /></button>
              </div>
              <div className="grid" style={{ gridTemplateColumns: "1fr 1fr 1fr", gap: 12 }}>
                <div className="field"><label htmlFor="an">{t("name")}</label>
                  <input id="an" className="input" value={agent.name} onChange={(e) => patchAgent({ name: e.target.value })} /></div>
                <div className="field"><label htmlFor="ar">{t("role")}</label>
                  <input id="ar" className="input" value={agent.role} onChange={(e) => patchAgent({ role: e.target.value })} /></div>
                <div className="field"><label htmlFor="ak">{t("kind")}</label>
                  <select id="ak" className="input" value={agent.kind} onChange={(e) => patchAgent({ kind: e.target.value as AgentKind })}>
                    {(["manager", "worker", "critic"] as const).map((k) => <option key={k} value={k}>{t(`kind_${k}`)}</option>)}
                  </select></div>
              </div>
              <div className="field">
                <span className="label">{t("model")}</span>
                <div className="row">
                  <button className={"chip" + (agent.model === "auto" ? " on" : "")} aria-pressed={agent.model === "auto"}
                    onClick={() => patchAgent({ model: agent.model === "auto" ? prefs.strongModel : "auto" })}>{t("autoModel")}</button>
                  {agent.model !== "auto" && (
                    <ModelPicker compact t={t} providers={providers} providerId={agent.providerId || prefs.providerId} model={agent.model}
                      onChange={(providerId, model) => patchAgent({ providerId, model: model || agent.model })} />
                  )}
                </div>
                {agent.model === "auto" && <span className="small">{t("autoHint")}</span>}
              </div>
              <div className="field">
                <label htmlFor="ap">{t("prompt")}</label>
                <textarea id="ap" className="input" rows={8} style={{ padding: 12, lineHeight: 1.55, resize: "vertical" }} value={agent.prompt}
                  onChange={(e) => patchAgent({ prompt: e.target.value })} />
              </div>
            </section>
          )}

          <aside className="teams-side">
            <div className="card">
              <h2>{t("scheme")}</h2>
              {(["manager", "pipeline", "discussion"] as Scheme[]).map((s) => (
                <button key={s} className={"scheme" + (draft.scheme === s ? " on" : "")} aria-pressed={draft.scheme === s} onClick={() => patch({ scheme: s })}>
                  <strong>{t(`scheme_${s}`)}</strong>
                  <span className="small">{t(`scheme_${s}_hint`)}</span>
                </button>
              ))}
            </div>
            <div className="card">
              <h2>{t("rules")}</h2>
              <div className="field"><label htmlFor="q">{t("quality")}</label>
                <select id="q" className="input" value={draft.quality} onChange={(e) => patch({ quality: e.target.value as Team["quality"] })}>
                  <option value="none">{t("quality_none")}</option>
                  <option value="critic">{t("quality_critic")}</option>
                </select></div>
              {draft.scheme === "discussion" ? (
                <div className="field"><label htmlFor="rd">{t("rounds")}</label>
                  <input id="rd" type="number" min={1} max={5} className="input" value={draft.rounds} onChange={(e) => patch({ rounds: Number(e.target.value) })} /></div>
              ) : (
                <div className="field"><label htmlFor="pl">{t("parallel")}</label>
                  <input id="pl" type="number" min={1} max={20} className="input" value={draft.parallel} onChange={(e) => patch({ parallel: Number(e.target.value) })} /></div>
              )}
              <div className="field"><label htmlFor="bd">{t("budget")}</label>
                <input id="bd" type="number" min={0} step={1} className="input" value={draft.budgetRub} onChange={(e) => patch({ budgetRub: Number(e.target.value) })} /></div>
              <label className="check"><input type="checkbox" checked={draft.askClarify} onChange={(e) => patch({ askClarify: e.target.checked })} /> {t("askClarify")}</label>
              {draft.scheme === "manager" && (
                <label className="check"><input type="checkbox" checked={draft.planApproval} onChange={(e) => patch({ planApproval: e.target.checked })} /> {t("planApproval")}</label>
              )}
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
