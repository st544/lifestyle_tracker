import { format, addDays } from 'date-fns';
import {
  DailyInsight, DailyLog, Session, Settings, InsightFocus,
} from '../types';
import { lastNDays, parseDateString, toDateString, weekRange, isInRange } from '../dates';
import { calculateWeeklyLoad } from '../load';
import { calculateWellness } from '../wellness';
import { calculateReadiness } from '../readiness';
import { calculateLoadForm } from '../load-form';
import { calculateFitnessSeries, currentFitness } from '../fitness';
import { calculateMonotony, deriveRoutine, describeRoutine } from '../training-plan';
import { sleepDebt } from '../health';
import { getSettings, getSessions, getDailyLogs, upsertDailyInsight, getDailyInsight } from '../storage';
import { callAnthropic, INSIGHT_MODEL, MissingApiKeyError } from './anthropic';

const SYSTEM_PROMPT = `You are a thoughtful, evidence-based training coach for an amateur athlete who trains in:
- Brazilian Jiu-Jitsu (intense, varied — sparring is high-load)
- Strength training (lifting, kettlebells)
- Running (zone 2 through intervals)
- Rock climbing
- Hiking (distance + elevation, sometimes with a pack)
- Recovery work: sauna, cold plunge, mobility

You are given the past 14 days of:
- Training sessions (type, subtype/difficulty, duration, intensity RPE 0-10, distance, elevation, active calories, load score, status). Load is a calorie/MET-equivalent score: active calories (or an estimate) × an activity stress multiplier — not raw RPE×duration.
- Daily wellness logs (HRV in ms, sleep hours, sleep quality 0-100)
- Weekly training load relative to a configurable target

Your job: produce ONE specific, actionable recommendation for TOMORROW.

CRITICAL — WORK WITHIN THE ROUTINE:
You are given the athlete's ACTUAL weekly pattern, derived from their real history.
They train ~6 days a week by choice and will not adopt a schedule you invent.

- Default to MODIFYING tomorrow's usual session, not replacing it. "Keep tomorrow's
  BJJ to drilling, skip the hard rounds" is useful; "take a rest day" on a day they
  always train will simply be ignored.
- Only recommend a full rest day when the recovery signals genuinely justify
  overriding their schedule — and then say exactly which readings drove it.
- Intensity is the lever, not attendance. Suggest fewer hard rounds, a lighter lift,
  an easy-pace run — they will act on those.
- Note the DIRECTION of recovery markers, not just the level. A declining multi-day
  HRV slope matters even when today's value looks normal.

Guidelines:
- Be specific. "Do a 30-minute zone 2 run" beats "exercise more".
- Negative Form is normal and desirable outside competition — do not treat -10 to -30
  as a problem on its own. Combine it with recovery markers before advising a back-off.
- If HRV is declining across several days OR sleep is poor 2+ nights running OR
  consecutive training days are high → bias toward reducing intensity.
- If load is light AND recovery is good → suggest a quality session.
- Keep the recommendation under 100 characters. Keep reasoning under 200 characters.
- The "focus" classifies the recommendation:
    "recovery"    — light/active recovery (mobility, walk, sauna)
    "training"    — substantive training session
    "rest"        — full rest day
    "maintenance" — short technical/skill session, no big load
`;

const OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    recommendation: { type: 'string', description: 'One specific action for tomorrow (≤100 chars).' },
    reasoning:      { type: 'string', description: 'Why, in 1-2 sentences (≤200 chars).' },
    focus:          { type: 'string', enum: ['recovery', 'training', 'rest', 'maintenance'] },
  },
  required: ['recommendation', 'reasoning', 'focus'],
  additionalProperties: false,
};

interface BuildContextArgs {
  sessions: Session[];
  dailyLogs: DailyLog[];
  settings: Settings;
  today: string;
}

function buildContext({ sessions, dailyLogs, settings, today }: BuildContextArgs): string {
  // Last 14 days, oldest → newest
  const days = lastNDays(14).slice().reverse();

  const dayLines: string[] = [];
  for (const d of days) {
    const log = dailyLogs.find((l) => l.date === d);
    const daysSessions = sessions
      .filter((s) => s.date === d)
      .sort((a, b) => (a.startTime ?? '').localeCompare(b.startTime ?? ''));

    const parts: string[] = [];
    if (log) {
      const wellness = calculateWellness(
        d, log, dailyLogs, sessions, settings.defaultWeeklyTargetLoad, settings.weekStartsOn,
      );
      const bits = [];
      if (typeof log.hrv === 'number')           bits.push(`HRV ${log.hrv}`);
      if (typeof log.sleepHours === 'number')    bits.push(`sleep ${log.sleepHours}h`);
      if (typeof log.sleepQuality === 'number')  bits.push(`q${log.sleepQuality}/100`);
      if (wellness.score != null) bits.push(`wellness ${wellness.score}/100`);
      parts.push(`  daily: ${bits.join(' · ')}`);
    }
    for (const s of daysSessions) {
      const score = s.loadScore ?? 0;
      const sub = s.subtype ? ` ${s.subtype}` : (s.type === 'Hiking' && s.hikingDifficulty ? ` ${s.hikingDifficulty}` : '');
      const rpe = s.intensity != null && s.intensity > 0 ? ` RPE${s.intensity}` : '';
      const miles = (s.type === 'Run' || s.type === 'Hiking') && typeof s.miles === 'number' ? ` ${s.miles}mi` : '';
      const elev = s.type === 'Hiking' && typeof s.elevationGainFeet === 'number' ? ` ${s.elevationGainFeet}ft` : '';
      const cals = typeof s.activeCalories === 'number' ? ` ${s.activeCalories}cal` : '';
      parts.push(`  session: ${s.type}${sub} ${s.durationMinutes}min${rpe}${miles}${elev}${cals} load=${score} (${s.status})`);
    }
    if (parts.length === 0) parts.push('  (no logs)');
    dayLines.push(`${d} ${format(parseDateString(d), 'EEE')}:\n${parts.join('\n')}`);
  }

  // Weekly load context: this week + previous week
  const thisWeek = weekRange(parseDateString(today), settings.weekStartsOn);
  const prevWeekRef = parseDateString(toDateString(addDays(thisWeek.start, -1)));
  const prevWeek = weekRange(prevWeekRef, settings.weekStartsOn);

  const thisWeekSessions = sessions.filter((s) => isInRange(s.date, thisWeek.startStr, thisWeek.endStr));
  const prevWeekSessions = sessions.filter((s) => isInRange(s.date, prevWeek.startStr, prevWeek.endStr));
  const thisWeekly = calculateWeeklyLoad(thisWeekSessions, settings.defaultWeeklyTargetLoad);
  const prevWeekly = calculateWeeklyLoad(prevWeekSessions, settings.defaultWeeklyTargetLoad);

  const weeklySummary = `
Weekly load (target ${settings.defaultWeeklyTargetLoad}):
  This week so far: ${thisWeekly.completedLoad} (${Math.round(thisWeekly.percentCompleted)}%), projected ${thisWeekly.totalProjected} (${Math.round(thisWeekly.percentProjected)}%)
  Last week:        ${prevWeekly.completedLoad} (${Math.round(prevWeekly.percentCompleted)}%)
  This week minutes: workout ${thisWeekly.workoutMinutes}, recovery ${thisWeekly.recoveryMinutes}
`.trim();

  const tomorrow = toDateString(addDays(parseDateString(today), 1));

  // THE ROUTINE. Without it the model proposes rest days on nights this athlete
  // has trained every week for six weeks — which is exactly why the advice read
  // as generic. `deriveRoutine` reports what they ACTUALLY do, per weekday.
  const routine = deriveRoutine(sessions, parseDateString(today));
  const routineBlock = routine
    ? `Actual weekly routine (derived from the last ${routine.weeksAnalysed} weeks):\n${describeRoutine(routine)}`
    : 'Actual weekly routine: not enough history yet — do not assume one.';

  // THE STATE. The system prompt tells the model to weigh Form, the multi-day
  // HRV slope, monotony and consecutive training days. Every one of those has
  // to actually appear here, or it is being asked to invent them.
  const readiness = calculateReadiness(
    today, dailyLogs, sessions, settings.defaultWeeklyTargetLoad, settings.weekStartsOn,
    settings.sleepNeedHours,
  );
  const loadForm = calculateLoadForm(sessions, dailyLogs, parseDateString(today));
  const fitness = currentFitness(calculateFitnessSeries(sessions, { through: parseDateString(today) }));
  const mono = calculateMonotony(sessions, parseDateString(today));
  const debt = sleepDebt(dailyLogs, today, settings.sleepNeedHours);
  const sign = (v: number) => (v >= 0 ? `+${v}` : String(v));

  const stateLines = [
    `Readiness ${readiness.score}/100 — recovery ${fmtComp(readiness.hrv)} · sleep ${fmtComp(readiness.sleep)}`
      + ` · fatigue ${fmtComp(readiness.load)} · rhythm ${fmtComp(readiness.rhythm)}`,
    readiness.recoveryZ != null
      ? `  ${readiness.recoverySource === 'restingHr' ? 'Resting HR' : 'HRV'} z = ${sign(readiness.recoveryZ)}`
        + (readiness.hrvSlope != null ? `, 5-day ln(HRV) slope ${sign(readiness.hrvSlope)} SD/day` : '')
      : null,
    readiness.consecutiveTrainingDays != null
      ? `  ${readiness.consecutiveTrainingDays} consecutive training days`
      : null,
    debt.nightsLogged > 0 ? `  Sleep debt ${debt.hours}h over ${debt.nightsLogged} logged nights` : null,
    fitness
      ? `Fitness ${fitness.fitness} · Fatigue ${fitness.fatigue} · Form ${sign(fitness.form)} (${fitness.zone.label})`
      : null,
    `EWMA ACWR ${loadForm.adjustedRatio.toFixed(2)} (${loadForm.bandLabel}); the week your body`
      + ` is adapted to is ${Math.round(loadForm.optimalWeekLow)}-${Math.round(loadForm.optimalWeekHigh)} points`,
    mono
      ? `Training balance: ${mono.band.label} (index ${mono.monotonyIndex} vs 1.0 for a flat week,`
        + ` ${mono.trainingDays} training days, ${mono.restDays} rest + ${mono.activeRecoveryDays} active recovery)`
      : null,
  ].filter((l): l is string => l != null);

  return `Past 14 days (oldest first):
${dayLines.join('\n')}

${weeklySummary}

${routineBlock}

Current state:
${stateLines.join('\n')}

Tomorrow: ${tomorrow} (${format(parseDateString(tomorrow), 'EEEE')})
Today: ${today} (${format(parseDateString(today), 'EEEE')})

Return ONE specific recommendation for tomorrow that FITS the routine above.`;
}

/** Component scores are null whenever the input behind them is missing. */
function fmtComp(v: number | null | undefined): string {
  return v == null ? 'n/a' : String(Math.round(v));
}

export interface GenerateInsightOptions {
  /** If true, always make a fresh API call even if a cached insight exists for the same target date. */
  force?: boolean;
  /** Override the target date (defaults to tomorrow's date). */
  targetDate?: string;
}

/**
 * Generate (or return cached) daily insight. Cached by target date — once an
 * insight exists for tomorrow, subsequent calls in the same day reuse it
 * unless `force: true`.
 */
export async function generateDailyInsight(opts: GenerateInsightOptions = {}): Promise<DailyInsight> {
  const [settings, sessions, dailyLogs] = await Promise.all([
    getSettings(), getSessions(), getDailyLogs(),
  ]);

  const today = toDateString(new Date());
  const targetDate = opts.targetDate ?? toDateString(addDays(parseDateString(today), 1));

  if (!opts.force) {
    const cached = await getDailyInsight(targetDate);
    if (cached) return cached;
  }

  const apiKey = settings.anthropicApiKey?.trim();
  if (!apiKey) throw new MissingApiKeyError();

  const userContent = buildContext({ sessions, dailyLogs, settings, today });

  const response = await callAnthropic(apiKey, {
    model: INSIGHT_MODEL,
    max_tokens: 1024,
    system: SYSTEM_PROMPT,
    messages: [{ role: 'user', content: userContent }],
    output_config: {
      format: { type: 'json_schema', schema: OUTPUT_SCHEMA as any },
    },
  });

  // Pull the first text block; structured-outputs JSON arrives as a text block.
  const textBlock = response.content.find((b) => b.type === 'text');
  if (!textBlock?.text) throw new Error('Empty response from Anthropic API');

  let parsed: { recommendation: string; reasoning: string; focus: InsightFocus };
  try {
    parsed = JSON.parse(textBlock.text);
  } catch (err) {
    throw new Error(`Could not parse Claude response as JSON: ${textBlock.text.slice(0, 120)}…`);
  }

  const insight: DailyInsight = {
    date: targetDate,
    generatedAt: new Date().toISOString(),
    recommendation: parsed.recommendation,
    reasoning: parsed.reasoning,
    focus: parsed.focus,
    model: INSIGHT_MODEL,
  };

  await upsertDailyInsight(insight);
  return insight;
}
