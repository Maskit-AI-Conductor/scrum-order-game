/**
 * The arcade shell: lobby, Game Mode picker, countdown, commentary, sound, HUD, result and
 * Run History. It drives a Scrum Race through the GameEngine contract only, so it works
 * unchanged for every Game Mode that registers.
 */

import { GAME_MODE_IDS, type GameModeId } from "../../shared/game-modes";
import { STEP_MS, type EngineEvent, type GameEngine, type Racer } from "../engine/contract";
import { GAME_MODE_CATALOG, type GameModeRegistry } from "../engine/registry";
import { fetchHistory, fetchRoster, saveRun } from "./api";
import { createCommentaryQueue, lineFor, withParticle, type CommentaryQueue } from "./commentary";
import { hudRows, polarityBadge, raceProgress } from "./hud";
import { MAX_GUESTS, MIN_RACERS, addGuest, canStart, createLobby, racers, removeGuest, toggle, type Lobby } from "./lobby";
import { pickGameMode } from "./mode-picker";
import { copyText, shortKoreaDate, speakerStreaks, streakTags, weeklyFirstCounts, type Run } from "./run-history";
import { createSfx } from "./sfx";

const LAST_MODE_KEY = "scrum-race:last-mode";
const MUTED_KEY = "scrum-race:muted";
const COUNTDOWN_STEP_MS = 500;
const RECENT_SHOWN = 8;

function $<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing #${id}`);
  return element as T;
}

/** Builds an element. Text always goes in as text, never as markup: Guest names are typed by hand. */
function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: { class?: string; text?: string; attrs?: Record<string, string>; style?: Record<string, string> } = {},
  children: (Node | null)[] = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props.class) node.className = props.class;
  if (props.text !== undefined) node.textContent = props.text;
  for (const [key, value] of Object.entries(props.attrs ?? {})) node.setAttribute(key, value);
  for (const [key, value] of Object.entries(props.style ?? {})) node.style.setProperty(key, value);
  for (const child of children) if (child) node.append(child);
  return node;
}

function stored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function store(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Private browsing: the arcade works without remembering.
  }
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** A seed pinned by `?seed=` (for repeatable browser tests), otherwise random. */
function raceSeed(): number {
  const pinned = new URLSearchParams(location.search).get("seed");
  if (pinned !== null && /^\d+$/.test(pinned)) return Number(pinned) >>> 0;
  return crypto.getRandomValues(new Uint32Array(1))[0]!;
}

const GUEST_REFUSALS = {
  empty: "게스트 이름을 입력해 주세요.",
  "too-long": "이름이 너무 깁니다. 20자 이내로 입력해 주세요.",
  duplicate: "이미 명단에 있는 이름입니다.",
  full: `게스트는 최대 ${MAX_GUESTS}명까지 추가할 수 있습니다.`,
} as const;

export async function startArcade(arcade: GameModeRegistry): Promise<void> {
  const available = arcade.available();
  const sfx = createSfx(stored(MUTED_KEY) === "1");
  let lobby: Lobby = createLobby(null, new Date());
  let runs: Run[] | null = null;
  let modeId: GameModeId | null = null;
  let racing = false;
  /** What the host has checked or unchecked by hand, so a roster arriving late does not undo it. */
  const choices = new Map<string, boolean>();

  // ---- Sound ----
  const muteButton = $<HTMLButtonElement>("mute");
  function paintMute() {
    muteButton.textContent = sfx.muted ? "🔇 소리 끔" : "🔊 소리 켬";
    muteButton.setAttribute("aria-pressed", String(sfx.muted));
  }
  muteButton.addEventListener("click", () => {
    sfx.unlock();
    sfx.setMuted(!sfx.muted);
    store(MUTED_KEY, sfx.muted ? "1" : "0");
    paintMute();
  });
  paintMute();

  // ---- Game Mode ----
  function showMode(id: GameModeId | null) {
    modeId = id;
    if (id) store(LAST_MODE_KEY, id);
    const info = id ? GAME_MODE_CATALOG[id] : null;
    $("mode-card").dataset.mode = id ?? "";
    $("mode-emoji").textContent = info?.emoji ?? "🚧";
    $("mode-name").textContent = info?.name ?? "게임 준비 중";
    $("mode-desc").textContent = info?.description ?? "플레이할 수 있는 게임 모드가 아직 없습니다.";
    const badge = $("mode-polarity");
    badge.hidden = info === null;
    if (info) {
      const polarity = polarityBadge(info.rulePolarity);
      badge.textContent = polarity.text;
      badge.classList.toggle("unusual", polarity.unusual);
    }
    for (const chip of $("chips").querySelectorAll<HTMLButtonElement>(".chip")) {
      chip.setAttribute("aria-pressed", String(chip.dataset.mode === id));
    }
    paintStart();
  }

  function rollMode() {
    showMode(pickGameMode(available, modeId ?? (stored(LAST_MODE_KEY) as GameModeId | null), Math.random));
  }

  for (const id of GAME_MODE_IDS) {
    const info = GAME_MODE_CATALOG[id];
    const playable = available.includes(id);
    const chip = el("button", { class: "chip", text: `${info.emoji} ${info.name}`, attrs: { type: "button", "data-mode": id, "aria-pressed": "false" } });
    if (!playable) {
      chip.disabled = true;
      chip.title = "준비 중인 게임 모드입니다";
      chip.append(el("small", { text: "준비 중" }));
    }
    chip.addEventListener("click", () => showMode(id));
    $("chips").append(chip);
  }
  const reroll = $<HTMLButtonElement>("reroll");
  // Reroll must always change the Game Mode, so it is offered only when there is another one.
  reroll.disabled = available.length < 2;
  if (reroll.disabled) reroll.title = "다른 게임 모드는 준비 중입니다";
  reroll.addEventListener("click", rollMode);

  // ---- Lobby ----
  function paintStart() {
    const count = racers(lobby).length;
    $("count").textContent = `${count}명 참가`;
    $<HTMLButtonElement>("start").disabled = !canStart(lobby) || modeId === null || racing;
    if (count < MIN_RACERS) say(`최소 ${MIN_RACERS}명이 참가해야 시작할 수 있습니다.`, true);
    else if ($("lobby-msg").dataset.kind === "min") say("");
  }

  function say(message: string, minimum = false) {
    const note = $("lobby-msg");
    note.textContent = message;
    note.dataset.kind = minimum ? "min" : message ? "info" : "";
    note.classList.toggle("warn", message !== "");
  }

  function paintRoster() {
    const grid = $("roster");
    grid.replaceChildren(
      ...lobby.people.map((person) => {
        const button = el(
          "button",
          { class: "person", attrs: { type: "button", "aria-pressed": String(person.checked), "data-name": person.name }, style: { "--c": person.color } },
          [
            el("span", { class: "person-emoji", text: person.emoji }),
            el("span", { class: "person-name", text: person.name }),
            person.onLeave ? el("span", { class: "person-tag", text: "🌴 휴가" }) : null,
            person.kind === "guest" ? el("span", { class: "person-tag guest", text: "게스트" }) : null,
          ],
        );
        button.addEventListener("click", () => {
          lobby = toggle(lobby, person.name);
          choices.set(person.name, !person.checked);
          paintRoster();
        });
        const wrap = el("div", { class: "person-wrap" }, [button]);
        if (person.kind === "guest") {
          const remove = el("button", { class: "remove", text: "✕", attrs: { type: "button", "aria-label": `${person.name} 게스트 삭제` } });
          remove.addEventListener("click", () => {
            lobby = removeGuest(lobby, person.name);
            say("");
            paintRoster();
          });
          wrap.append(remove);
        }
        return wrap;
      }),
    );
    paintStart();
  }

  $<HTMLFormElement>("guest-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const input = $<HTMLInputElement>("guest-name");
    const result = addGuest(lobby, input.value);
    lobby = result.lobby;
    if (result.ok) {
      input.value = "";
      say("");
    } else {
      say(GUEST_REFUSALS[result.reason]);
    }
    paintRoster();
  });

  // ---- Run History ----
  function paintHistory() {
    const streaks = $("streaks");
    const weekly = $("weekly");
    const recent = $("recent");
    if (runs === null) {
      streaks.replaceChildren(el("p", { class: "empty", text: "팀 기록을 불러오지 못했습니다. 레이스는 그대로 진행할 수 있어요." }));
      weekly.replaceChildren();
      recent.replaceChildren();
      return;
    }
    const { first, last } = speakerStreaks(runs);
    const streakRows = [
      first ? el("p", { class: "streak" }, [document.createTextNode(`🔥 ${first.name} · `), el("b", { text: `${first.count}연속 1번 발언` })]) : null,
      last ? el("p", { class: "streak" }, [document.createTextNode(`🐢 ${last.name} · `), el("b", { text: `${last.count}연속 마지막 발언` })]) : null,
    ].filter((row) => row !== null);
    streaks.replaceChildren(...(streakRows.length ? streakRows : [el("p", { class: "empty", text: "지금은 연속 기록이 없습니다." })]));

    const counts = weeklyFirstCounts(runs, new Date());
    weekly.replaceChildren(
      ...(counts.length
        ? counts.map((entry) => el("span", { class: "pill" }, [document.createTextNode(entry.name), el("b", { text: `${entry.count}회` })]))
        : [el("p", { class: "empty", text: "이번 주 기록이 아직 없습니다." })]),
    );

    recent.replaceChildren(
      ...(runs.length
        ? runs.slice(0, RECENT_SHOWN).map((run) => {
            const info = GAME_MODE_CATALOG[run.gameMode];
            return el("li", {}, [
              el("strong", { text: `${shortKoreaDate(new Date(run.at))} · ${info.emoji} ${info.name}` }),
              document.createTextNode(run.speakingOrder.join(" → ")),
            ]);
          })
        : [el("li", { class: "empty", text: "아직 기록이 없습니다. 첫 레이스를 시작해 보세요!" })]),
    );
  }

  // ---- Scrum Race ----
  const canvas = $<HTMLCanvasElement>("stage");
  const context = canvas.getContext("2d")!;

  function fitCanvas() {
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    return { width, height };
  }

  function showLine(line: string) {
    const target = $("commentary-line");
    target.textContent = line;
    target.classList.remove("fresh");
    void target.offsetWidth;
    target.classList.add("fresh");
  }

  function paintHud(engine: GameEngine, people: readonly Racer[]) {
    const standings = engine.standings();
    $("hud").replaceChildren(
      ...hudRows(standings, people).map((row) =>
        el("li", { class: row.placed ? "placed" : "", style: { "--c": row.color } }, [
          el("span", { class: "rank", text: String(row.rank) }),
          el("span", { text: row.emoji }),
          el("span", { class: "nm", text: row.placed ? `${row.name} ✓` : row.name }),
          el("i", { style: { width: `${row.percent}%` } }),
        ]),
      ),
    );
    const percent = Math.round(raceProgress(standings) * 100);
    $("race-bar").style.width = `${percent}%`;
    $("race-bar").parentElement!.setAttribute("aria-valuenow", String(percent));
    $("race-time").textContent = `${(engine.elapsedMs / 1000).toFixed(1)}s`;
  }

  function play(events: EngineEvent[], queue: CommentaryQueue, engine: GameEngine, headCount: number) {
    for (const event of events) {
      if (event.type === "sound") {
        sfx.cue(event.cue, event.intensity, event.pitch);
      } else if (event.type === "commentary") {
        queue.push(lineFor(event, Math.random), engine.elapsedMs);
      } else if (event.slot === 1) {
        queue.push(`🥇 ${withParticle(event.name, "이/가")} 1번 발언 확정!`, engine.elapsedMs);
      } else if (event.slot === headCount) {
        // The Scrum Race ends on this frame, so the closing line cannot wait its turn in the queue.
        showLine(`${event.name}, 오늘의 마지막 발언자입니다!`);
      }
    }
  }

  async function countdown() {
    const overlay = $("countdown");
    overlay.hidden = false;
    for (const label of ["3", "2", "1", "GO!"]) {
      overlay.textContent = label;
      overlay.classList.remove("pop");
      void overlay.offsetWidth;
      overlay.classList.add("pop");
      sfx.countdown(label === "GO!");
      await wait(label === "GO!" ? COUNTDOWN_STEP_MS - 50 : COUNTDOWN_STEP_MS);
    }
    overlay.hidden = true;
  }

  /** Runs the engine at its fixed step against the display's clock until it finishes. */
  function runToFinish(engine: GameEngine, people: readonly Racer[]): Promise<void> {
    const queue = createCommentaryQueue({ minGapMs: 1400, maxWaiting: 3, staleAfterMs: 3500 });
    return new Promise((resolve) => {
      let previous = performance.now();
      let owed = 0;
      let frames = 0;
      const frame = (now: number) => {
        // A backgrounded tab resumes where it paused instead of fast-forwarding.
        owed += Math.min(now - previous, 100);
        previous = now;
        while (owed >= STEP_MS && !engine.finished) {
          play(engine.step(), queue, engine, people.length);
          owed -= STEP_MS;
        }
        engine.render(context, fitCanvas());
        const line = queue.next(engine.elapsedMs);
        if (line) showLine(line);
        if (frames++ % 6 === 0 || engine.finished) paintHud(engine, people);
        if (engine.finished) resolve();
        else requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    });
  }

  async function startRace() {
    const mode = modeId ? arcade.get(modeId) : undefined;
    const people = racers(lobby);
    if (!mode || people.length < MIN_RACERS || racing) return;
    racing = true;
    sfx.unlock();
    const badge = polarityBadge(mode.info.rulePolarity);
    $("race-mode").textContent = `${mode.info.emoji} ${mode.info.name}`;
    $("race-polarity").textContent = badge.text;
    $("race-polarity").title = badge.detail;
    $("race-polarity").classList.toggle("unusual", badge.unusual);
    $("lobby").hidden = true;
    $("race").hidden = false;
    showLine("곧 출발합니다!");

    const engine = mode.create(people, raceSeed());
    engine.render(context, fitCanvas());
    paintHud(engine, people);
    await countdown();
    showLine("출발했습니다!");
    await runToFinish(engine, people);
    await wait(650);
    showResult(mode.info.id, engine.speakingOrder() ?? people.map((p) => p.name), people);
  }

  // ---- Result ----
  let lastCopy = "";

  function showResult(id: GameModeId, order: string[], people: readonly Racer[]) {
    const info = GAME_MODE_CATALOG[id];
    const byName = new Map(people.map((p) => [p.name, p]));
    const now = new Date();
    const tags = streakTags(order, runs ?? []);
    $("result-mode").textContent = `${shortKoreaDate(now)} · ${info.emoji} ${info.name}`;
    // The rule is repeated here, where the order is read out: a first-out order looks upside down without it.
    const polarity = polarityBadge(info.rulePolarity);
    $("result-polarity").textContent = polarity.text;
    $("result-polarity").classList.toggle("unusual", polarity.unusual);
    $("result-rule").textContent = polarity.unusual ? polarity.detail : "";
    $("result-list").replaceChildren(
      ...order.map((name, i) =>
        el("li", { style: { "--c": byName.get(name)?.color ?? "#B0B0B0" } }, [
          el("span", { class: "rank", text: String(i + 1) }),
          el("span", { text: byName.get(name)?.emoji ?? "" }),
          el("span", { class: "nm", text: name }),
          tags[name] ? el("span", { class: "tag", text: tags[name] }) : null,
        ]),
      ),
    );
    lastCopy = copyText(order.map((name) => ({ name, emoji: byName.get(name)?.emoji ?? "" })), info, now);
    $("result-msg").textContent = "팀 기록에 저장하는 중…";
    $("result-msg").classList.remove("warn");
    $("result").hidden = false;
    sfx.fanfare();
    $<HTMLButtonElement>("copy").focus();

    // Saving never blocks the result: the Speaking Order is already on screen.
    const run: Run = { at: now.toISOString(), gameMode: id, rulePolarity: info.rulePolarity, speakingOrder: order };
    void saveRun(run).then(async (saved) => {
      if (saved) {
        // Without a loaded history there is nothing to add to: read the shared one afresh.
        runs = runs === null ? await fetchHistory() : [run, ...runs];
        $("result-msg").textContent = "팀 기록에 저장했습니다.";
      } else {
        $("result-msg").textContent = "팀 기록 저장에 실패했습니다. 발언 순서는 그대로 사용하세요.";
        $("result-msg").classList.add("warn");
      }
      paintHistory();
    });
  }

  $("copy").addEventListener("click", async () => {
    let copied = false;
    try {
      await navigator.clipboard.writeText(lastCopy);
      copied = true;
    } catch {
      const area = el("textarea", { attrs: { readonly: "" }, style: { position: "fixed", opacity: "0" } });
      area.value = lastCopy;
      document.body.append(area);
      area.select();
      copied = document.execCommand("copy");
      area.remove();
    }
    $("copy").textContent = copied ? "✅ 복사했습니다" : "복사하지 못했습니다";
    setTimeout(() => ($("copy").textContent = "📋 발언 순서 복사"), 1800);
  });

  $("again").addEventListener("click", () => {
    $("result").hidden = true;
    $("race").hidden = true;
    $("lobby").hidden = false;
    racing = false;
    rollMode();
    void refresh();
  });

  $("start").addEventListener("click", () => void startRace());
  window.addEventListener("resize", () => {
    if (!$("race").hidden) fitCanvas();
  });

  // ---- Arrive ----
  /**
   * Reads the roster and Run History afresh: on arrival, and before every rematch, so a tab left
   * open overnight does not keep yesterday's leave or miss other people's Scrum Races.
   */
  async function refresh() {
    const [roster, history] = await Promise.all([fetchRoster(), fetchHistory()]);
    // Keep Guests, and whatever the host checked or unchecked by hand.
    const guests = lobby.people.filter((p) => p.kind === "guest");
    lobby = createLobby(roster, new Date());
    for (const guest of guests) lobby = addGuest(lobby, guest.name).lobby;
    for (const person of lobby.people) {
      const chosen = choices.get(person.name);
      if (chosen !== undefined && chosen !== person.checked) lobby = toggle(lobby, person.name);
    }
    const onLeave = lobby.people.filter((p) => p.onLeave).length;
    const note = $("roster-note");
    note.classList.toggle("warn", roster === null);
    note.textContent =
      roster === null
        ? "⚠️ 오피스 명단을 불러오지 못해 기본 명단으로 시작합니다."
        : onLeave > 0
          ? `🌴 휴가 중인 ${onLeave}명은 자동으로 제외했습니다. 눌러서 다시 넣을 수 있어요.`
          : "이름을 눌러 참가 여부를 바꿀 수 있습니다.";
    runs = history ?? runs;
    paintRoster();
    paintHistory();
  }

  rollMode();
  paintRoster();
  paintHistory();
  $("roster-note").textContent = "오피스 명단을 불러오는 중…";
  await refresh();
}
