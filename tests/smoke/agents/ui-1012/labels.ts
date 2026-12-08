// "Jev overrides the LLM" / "(Jev agreed)" (rule of 2026-10-12): an override only when Jev's
// running order differs from the LLM's (sameCommand); "(Jev agreed)" when the command is
// continueLlm, or when the source is the LLM and Jev's latest APPLIED choice is continue_llm made
// at or after the LLM's order. Orders go through the real engine (issueCommand); Jev's decisions
// are recorded the way JevController.decide records them (issue if applied, then push).
import { battle, controllers, json, doc, check, done, heroesOf } from './lib';
import { AiPanel } from '../../../../src/ui/AiPanel';
import { Faction, IHero, HeroCommand } from '../../../../src/types/types';

const never = () => new Promise<Response>(() => {});
const panel = new AiPanel();

function setup(s = 21) {
  const b = battle({ friendlyAI: 'jev+llm', enemyAI: 'none' }, s);
  const w = controllers(b.engine, b.sm, Faction.FRIENDLY, 'jev+llm', never, never);
  const [h1, h2] = heroesOf(b.sm, Faction.FRIENDLY);
  const at = (t: number) => (b.bf.elapsedTime = t);
  const llm = (h: IHero, c: HeroCommand, t: number) => { at(t); b.engine.issueCommand(h, c, 'llm'); };
  const JEV: Record<string, (h: IHero) => HeroCommand> = {
    continue_llm: () => ({ type: 'continueLlm' }),
    hold: (h) => ({ type: 'hold', at: { x: Math.floor(h.position.x), y: Math.floor(h.position.y) } }),
    retreat: () => ({ type: 'retreat' }),
    attack: () => ({ type: 'attack' }),
  };
  const jev = (h: IHero, choice: string, confidence: number, t: number) => {
    at(t);
    const applied = confidence >= 0.4;
    if (applied) b.engine.issueCommand(h, JEV[choice](h), 'jev');
    w.jev!.decisions.push({ time: t, heroIndex: h.heroIndex, choice, confidence, applied, latencyMs: 900 });
  };
  const view = (h: IHero) => {
    panel.update({ west: w, east: {} }, b.cfg, b.bf.elapsedTime, b.sm.getHeroes(), b.sm);
    const block = doc.getElementById('ai-col-west')!.querySelectorAll('.ai-hero').find((e) => e.querySelector('.ai-hero-name')?.textContent === `Hero ${h.heroIndex}`)!;
    const now = block.querySelectorAll('.ai-kv').find((e) => e.querySelector('.ai-k')?.textContent === 'now')!;
    const text = now.textContent.replace(/^now/, '');
    return { text, agreed: text.includes('(Jev agreed)'), override: !!block.querySelector('.ai-override') || block.classList.contains('override') };
  };
  return { b, w, h1, h2, llm, jev, view };
}
const moveTo = (x: number, y: number): HeroCommand => ({ type: 'move', target: { x, y } });

// 1. The LLM orders, Jev follows (a repeat: the LLM's order stays in effect)
{
  const { h1, llm, jev, view } = setup();
  llm(h1, moveTo(40, 40), 20);
  jev(h1, 'continue_llm', 0.9, 24);
  const v = view(h1);
  check('LLM order, Jev follows it: "(Jev agreed)", no override', v.agreed && !v.override, v.text);
  // 2. Jev's next decision is too unsure to apply: its latest APPLIED choice is still "follow"
  jev(h1, 'hold', 0.3, 28);
  const v2 = view(h1);
  check('then an unsure Jev "hold" (not applied): still "(Jev agreed)" (latest applied choice is follow)', v2.agreed, `now: "${v2.text}"`);
  // 3. A newer, different LLM order: Jev has not agreed to it
  jev(h1, 'continue_llm', 0.9, 32);
  llm(h1, moveTo(80, 80), 40);
  const v3 = view(h1);
  check('newer, different LLM order: no "(Jev agreed)" until Jev answers after it', !v3.agreed && !v3.override, v3.text);
  // 4. The LLM restates that order (same order, age kept): Jev follows it at 44
  jev(h1, 'continue_llm', 0.9, 44);
  llm(h1, { ...moveTo(80, 80), reason: 'again' }, 60);
  const v4 = view(h1);
  check('LLM restates its order after Jev followed it: still "(Jev agreed)"', v4.agreed && !v4.override, v4.text);
}

// 5. Same situation reached the other way: Jev first overrode the LLM, then went back to it
//    (continueLlm becomes the command), then an unsure "hold". Compare with case 2.
{
  const { h1, llm, jev, view } = setup();
  llm(h1, moveTo(40, 40), 20);
  jev(h1, 'hold', 0.9, 24);
  const o = view(h1);
  check('Jev holds while the LLM moves: "Jev overrides the LLM"', o.override && !o.agreed, o.text);
  jev(h1, 'continue_llm', 0.9, 28);
  jev(h1, 'hold', 0.3, 32);
  const a = view(h1);
  // case 2 above: same history from the panel's point of view (LLM move, Jev's latest applied
  // choice "follow", latest choice an unsure hold) but a different label
  const c2 = setup();
  c2.llm(c2.h1, moveTo(40, 40), 20);
  c2.jev(c2.h1, 'continue_llm', 0.9, 28);
  c2.jev(c2.h1, 'hold', 0.3, 32);
  const b2 = c2.view(c2.h1);
  check('same last applied choice ("follow") + unsure hold: same label whichever way Jev came back', a.agreed === b2.agreed, `after an override: "${a.text}"; without one: "${b2.text}"`);
}

// 6. Jev's decisions for another hero never label this one
{
  const { h1, h2, llm, jev, view } = setup();
  llm(h1, moveTo(40, 40), 20);
  llm(h2, moveTo(50, 50), 20);
  jev(h2, 'continue_llm', 0.9, 24);
  const v1 = view(h1);
  const v2 = view(h2);
  check('Jev follows the LLM for hero 2 only: hero 1 not "(Jev agreed)", hero 2 is', !v1.agreed && v2.agreed, `hero 1 "${v1.text}", hero 2 "${v2.text}"`);
}

// 7. A hero the LLM never ordered: Jev's own order is not an override
{
  const { h1, jev, view } = setup();
  jev(h1, 'hold', 0.9, 4);
  const v = view(h1);
  check('no LLM order, Jev holds: Jev\'s, no override, no "(Jev agreed)"', v.text.startsWith('Jev') && !v.override && !v.agreed, v.text);
}

// 8. Jev's retreat while the LLM ordered a retreat: the same order, not an override; Jev's
//    attack while the LLM moves: an override
{
  const { h1, h2, llm, jev, view } = setup();
  llm(h1, { type: 'retreat' }, 20);
  jev(h1, 'retreat', 0.9, 24);
  const v = view(h1);
  check('both retreat: not an override', !v.override, v.text);
  llm(h2, moveTo(60, 60), 20);
  jev(h2, 'attack', 0.9, 24);
  const v2 = view(h2);
  check('LLM move, Jev attack: override', v2.override, v2.text);
}

// 9. Jev's "follow" answered from a request sent before the LLM's order (time < order time)
{
  const { h1, llm, jev, view } = setup();
  llm(h1, moveTo(40, 40), 20);
  jev(h1, 'continue_llm', 0.9, 19.5); // request sent at 19.5, answer applied after the order
  const v = view(h1);
  check('Jev\'s "follow" from a request sent before the order: no "(Jev agreed)"', !v.agreed, v.text);
}

// 10. AI hero without any order yet (start of a match): whose order is "now"?
{
  const { h1, view } = setup();
  const v = view(h1);
  check('AI hero with no order yet: not labelled as the rule layer\'s', !v.text.startsWith('rules'), `now: "${v.text}" (the rule layer only commands heroes with controller "rule")`);
}
done();
