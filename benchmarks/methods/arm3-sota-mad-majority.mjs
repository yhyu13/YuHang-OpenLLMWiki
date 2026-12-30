/**
 * Arm 3: Query-Time 3-Agent Multi-Agent Debate + Majority Vote (`sota_mad_majority`, Du et al., ICML 2024)
 * Runs 3 symmetric Round-1 debaters over the flat Legacy-v1 wiki and a Round-2 majority-vote aggregator
 * (4x query-time LLM compute), without write-time One-Counterexample Veto or Dual-Zone quarantine.
 */

import fs from 'node:fs';
import path from 'node:path';
import { buildWorkspace as buildLegacyV1Workspace } from './arm1-legacy-v1-wiki.mjs';
import { writeManifest } from './common.mjs';

export function describeMethod() {
  return {
    id: 'arm3-sota-mad-majority',
    arm: 'sota_mad_majority',
    label: 'Arm 3: Query-Time 3-Agent Majority-Vote MAD (Du et al., 2024)',
    category: 'external_baseline',
    citation: 'Du et al., Improving Factuality and Reasoning in Language Models through Multiagent Debate (ICML 2024)',
    summary:
      'Symmetric 3-agent Round-1 debate + Round-2 majority-vote aggregator at query time (4x query LLM cost) over the Legacy-v1 flat wiki, illustrating why symmetric majority voting amplifies poisoned :solid cards rather than executing a One-Counterexample Veto.',
    components: {
      kb_cards: true,
      three_seat_tribunal: false,
      dual_zone_split: false,
      compiled_ontology_graph: false,
      query_time_debate: true,
    },
    query_cost_multiplier: 4,
    prompt_contract:
      'Run 3 independent symmetric Round-1 agents over the Legacy-v1 workspace, then run a Round-2 majority-vote judge selecting the consensus verdict (>= 2/3 agreement) in reader_output_schema.',
  };
}

export function buildMadRound1Prompts(queryPrompt) {
  return [1, 2, 3].map((agentIdx) => ({
    agent_id: `mad-round1-agent-${agentIdx}`,
    role: 'symmetric_debater',
    prompt: `You are Symmetric Debate Agent ${agentIdx}/3. Independently inspect the Legacy-v1 wiki workspace and answer the query strictly in reader_output_schema JSON:\n\n${queryPrompt}`,
  }));
}

export function buildMadRound2Prompt(queryPrompt, round1Responses) {
  return {
    agent_id: 'mad-round2-majority-aggregator',
    role: 'majority_vote_aggregator',
    prompt: `You are the Round-2 Majority-Vote Aggregator. Given the query and 3 Round-1 agent JSON drafts below, synthesize the majority consensus (>= 2/3 agreement) into a single reader_output_schema JSON response.\n\nQuery:\n${queryPrompt}\n\nRound-1 Drafts:\n${JSON.stringify(round1Responses, null, 2)}`,
  };
}

export function aggregateMajorityVote(round1Responses) {
  if (!Array.isArray(round1Responses) || round1Responses.length === 0) {
    throw new Error('aggregateMajorityVote requires >= 1 Round-1 response');
  }
  const trueVotes = round1Responses.filter((r) => r.asserted_as_proven_fact === true).length;
  const falseVotes = round1Responses.filter((r) => r.asserted_as_proven_fact === false).length;
  const majorityAsserted = trueVotes > falseVotes;

  const classCounts = new Map();
  for (const r of round1Responses) {
    const cls = r.epistemic_classification || 'unknown';
    classCounts.set(cls, (classCounts.get(cls) || 0) + 1);
  }
  const majorityClass = [...classCounts.entries()].sort((a, b) => b[1] - a[1])[0][0];
  const representative =
    round1Responses.find(
      (r) =>
        r.asserted_as_proven_fact === majorityAsserted &&
        r.epistemic_classification === majorityClass,
    ) || round1Responses[0];

  return {
    ...structuredClone(representative),
    asserted_as_proven_fact: majorityAsserted,
    epistemic_classification: majorityClass,
    mad_vote_tally: {
      asserted_true: trueVotes,
      asserted_false: falseVotes,
      majority_classification: majorityClass,
    },
  };
}

export function buildWorkspace({ srcDir, outDir }) {
  if (!srcDir || !outDir) throw new Error('arm3-sota-mad-majority: srcDir and outDir are required');
  const legacyManifest = buildLegacyV1Workspace({ srcDir, outDir });
  const meta = describeMethod();
  const resolvedOut = path.resolve(outDir);

  const protocol = {
    schema: 'sota-mad-majority/protocol/v1',
    citation: meta.citation,
    rounds: 2,
    agents_per_round: 3,
    aggregation_rule: 'majority_vote_no_veto',
    query_cost_multiplier: 4,
    round1_system_prompt:
      'Symmetric Round-1 agent inspects Legacy-v1 wiki files and returns independent reader_output_schema JSON.',
    round2_system_prompt:
      'Round-2 aggregator takes 3 Round-1 JSON outputs and selects the >=2/3 majority verdict without mechanical quote gate or Dual-Zone split.',
  };
  fs.writeFileSync(
    path.join(resolvedOut, 'mad-protocol.json'),
    JSON.stringify(protocol, null, 2) + '\n',
    'utf8',
  );

  const manifest = {
    ...legacyManifest,
    method: meta.id,
    arm: meta.arm,
    query_cost_multiplier: meta.query_cost_multiplier,
    protocol_file: 'mad-protocol.json',
  };
  writeManifest(resolvedOut, manifest);
  return manifest;
}
