const HISTORY_LIMIT = 24;
const eventTitles = new Map(Object.entries({
  analysis: 'Preparing records',
  'cadence-control': 'Transition timing',
  catalog: 'Catalog search',
  completed: 'Set complete',
  'copilot-control': 'Deck control',
  'genre-phase': 'Genre change',
  loaded: 'Deck ready',
  mix: 'Mix started',
  plan: 'Set order chosen',
  'plan-applied': 'Mix plan applied',
  playing: 'Playback started',
  prepared: 'Opening decks ready',
  queue: 'Queue changed',
  'queue-applied': 'Queue applied',
  'queue-ready': 'Queue verified',
  'queue-skipped': 'Track skipped',
  'stream-recovered': 'Playback recovered',
  takeover: 'Deck control changed',
  technique: 'Mix technique',
  'tempo-aligned': 'Deck tempo aligned',
  timing: 'Handoff timing',
  transition: 'Handoff confirmed',
}));
const decisionTitles = new Map(Object.entries({
  applied: 'Plan applied',
  decided: 'Selection made',
  failed: 'Planner stopped',
  held: 'Selection on hold',
  kept: 'Set order kept',
  search: 'Search chosen',
  selected: 'Selection made',
  staged: 'Selection staged',
  superseded: 'Selection replaced',
}));
const routineSteps = new Set(['Read the current set','A lookup could not be answered']);

function visibleText(value) {
  if (typeof value !== 'string' || /file:\/\/|\/(?:Users|home)\//i.test(value)) return '';
  return value.trim();
}

export function createActivityHistory() {
  let rows = [];

  function merge(incoming) {
    if (!incoming.length) return;
    const known = new Map(rows.map(row => [row.key,row]));
    for (const row of incoming) {
      if (!known.has(row.key)) known.set(row.key,row);
    }
    const next = [...known.values()].sort((a,b) => b.at-a.at).slice(0,HISTORY_LIMIT);
    if (next.length !== rows.length || next.some((row,index) => rows[index] !== row)) rows = next;
  }

  return {
    native(events = []) {
      merge(events.flatMap(event => {
        const title = eventTitles.get(event.kind);
        const detail = visibleText(event.text);
        if (!title || !detail || !Number.isFinite(event.at)) return [];
        return [{title,detail,at:event.at,key:JSON.stringify(['native',event.at,event.kind,detail])}];
      }));
    },
    planner(rounds = []) {
      merge(rounds.flatMap(round => {
        const lookups = (round.steps ?? []).flatMap(step => {
          const title = visibleText(step.text);
          const detail = visibleText(step.result).replace(/^·\s*/, '');
          if (!title || routineSteps.has(title) || !detail || !Number.isFinite(step.at)) return [];
          return [{title,detail,at:step.at,key:JSON.stringify(['lookup',round.id,step.at,title,detail])}];
        }).slice(-3);
        const title = decisionTitles.get(round.status);
        const winner = visibleText(round.winner);
        const reason = visibleText(round.reason);
        const detail = [winner,reason].filter(Boolean).join('\n');
        if (!title || !detail || !Number.isFinite(round.at)) return lookups;
        // A planner round can update its time while retaining the same decision.
        return [...lookups,{title,detail,at:round.at,key:JSON.stringify(['planner',round.id,title,winner,reason])}];
      }));
    },
    read() { return rows; },
  };
}
