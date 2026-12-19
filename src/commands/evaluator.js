import fs from 'fs-extra';
import path from 'path';
import chalk from 'chalk';
import { fileURLToPath } from 'url';
import { normalizeFallbacks } from '../lib/model-config.js';
import { resolveModel } from '../lib/model-resolver.js';
import { resolveModelForTui } from '../lib/model-resolver.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const PROPOSAL_REQUIRED_FIELDS = ['role', 'model', 'confidence'];
const PROPOSAL_CANONICAL_FIELDS = [
  'role',
  'model',
  'confidence',
  'reason',
  'timestamp',
  'data',
];
const RISK_LEVELS = ['low', 'medium', 'high'];
const FALLBACKS_PATH = path.resolve(
  __dirname,
  '..',
  'assets',
  'config',
  'model-fallbacks.json'
);

// Modelo default para el rol evaluator, resuelto via model-resolver + equivalencias opencode.
// Se usa como referencia cuando no se provee un modelo explícito en la propuesta.
const DEFAULT_EVALUATOR_MODEL = resolveModelForTui('evaluator', 'opencode') || 'opencode/qwen3.8-flash#xhigh';

// Regex de modelo: requiere al menos un '/', #variante opcional.
// Acepta: nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none, opencode/qwen3.8-flash#xhigh, etc.
const MODEL_REGEX = /^[a-z0-9._-]+(\/[a-z0-9._-]+)+(\#[a-z0-9._-]+)?$/i;

function loadConfigRoles(configPath = FALLBACKS_PATH) {
  const raw = fs.readJsonSync(configPath);
  const normalizado = normalizeFallbacks(raw);
  return new Set(Object.keys(normalizado));
}

function isValidModelFormat(modelName) {
  if (!modelName || typeof modelName !== 'string') {
    return { valid: false, reason: 'no model provided' };
  }
  if (MODEL_REGEX.test(modelName)) {
    return { valid: true, reason: 'model format valid' };
  }
  return { valid: false, reason: 'model format invalid' };
}

function fieldIsPresent(value) {
  return value !== undefined && value !== null && value !== '';
}

function evaluateProposal(proposal, configRoles) {
  const errors = [];

  if (!proposal || typeof proposal !== 'object' || Array.isArray(proposal)) {
    errors.push('La propuesta debe ser un objeto');
    return { valid: false, errors, proposal };
  }

  for (const field of PROPOSAL_REQUIRED_FIELDS) {
    if (!fieldIsPresent(proposal[field])) {
      errors.push(`Falta el campo requerido "${field}"`);
    }
  }

  if (proposal.role && typeof proposal.role !== 'string') {
    errors.push('El campo "role" debe ser una cadena de texto');
  }
  if (proposal.model && typeof proposal.model !== 'string') {
    errors.push('El campo "model" debe ser una cadena de texto');
  }
  if (proposal.confidence !== undefined) {
    if (typeof proposal.confidence !== 'number') {
      errors.push('El campo "confidence" debe ser un número');
    } else if (proposal.confidence < 0 || proposal.confidence > 1) {
      errors.push('El campo "confidence" debe estar entre 0 y 1');
    }
  }

  if (proposal.riskLevel && !RISK_LEVELS.includes(proposal.riskLevel)) {
    errors.push(
      'El campo "riskLevel" debe ser "low", "medium" o "high"'
    );
  }

  if (
    fieldIsPresent(proposal.role) &&
    configRoles &&
    !configRoles.has(proposal.role)
  ) {
    errors.push(`Rol "${proposal.role}" no definido en model-fallbacks.json`);
  }

  if (fieldIsPresent(proposal.model)) {
    const modelCheck = isValidModelFormat(proposal.model);
    if (!modelCheck.valid) {
      errors.push(`Modelo inválido: ${proposal.model}`);
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    proposal,
  };
}

function countFilledCanonicalFields(proposal) {
  return PROPOSAL_CANONICAL_FIELDS.filter((field) =>
    fieldIsPresent(proposal[field])
  ).length;
}

function scoreProposal(proposal) {
  let score = 0;

  // Modelo válido: +30, +5 si confidence > 0.9
  const modelCheck = isValidModelFormat(proposal.model);
  if (modelCheck.valid) {
    score += 30;
    if (typeof proposal.confidence === 'number' && proposal.confidence > 0.9) {
      score += 5;
    }
  }

  // Riesgo
  if (proposal.riskLevel === 'low') {
    score += 25;
  } else if (proposal.riskLevel === 'medium') {
    score += 12.5;
  } else if (proposal.riskLevel === 'high') {
    score += 5;
  }

  // Confidence
  if (typeof proposal.confidence === 'number') {
    score += Math.round(proposal.confidence * 20);
  }

  // Completitud: campos canónicos no vacíos / 6 * 15
  const filled = countFilledCanonicalFields(proposal);
  score += Math.round((filled / PROPOSAL_CANONICAL_FIELDS.length) * 15);

  return Math.min(score, 100);
}

function detectContradictions(validProposals) {
  const contradictions = [];
  if (!Array.isArray(validProposals) || validProposals.length < 2) {
    return contradictions;
  }

  // multiple-high-risk: >1 propuesta con riskLevel 'high'
  const highRiskCount = validProposals.filter(
    (p) => p.riskLevel === 'high'
  ).length;
  if (highRiskCount > 1) {
    contradictions.push({
      type: 'multiple-high-risk',
      description: `${highRiskCount} propuestas marcadas como riesgo alto`,
      impact: 'high',
    });
  }

  // model-diversity-same-role: rol con >1 modelo de distintos providers
  const modelsByRole = {};
  for (const p of validProposals) {
    if (!modelsByRole[p.role]) modelsByRole[p.role] = [];
    modelsByRole[p.role].push(p.model);
  }
  for (const [role, models] of Object.entries(modelsByRole)) {
    if (models.length > 1) {
      const uniqueProviders = new Set(
        models.map((m) => (m && m.split('/')[0]) || 'custom')
      );
      if (uniqueProviders.size > 1) {
        contradictions.push({
          type: 'model-diversity-same-role',
          description: `Role "${role}" tiene ${models.length} modelos de ${uniqueProviders.size} providers diferentes`,
          impact: 'medium',
        });
      }
    }
  }

  return contradictions;
}

function assessRisks(sorted, contradictions) {
  const riskFactors = [];
  const blockingIssues = [];

  let overallRisk = 'HIGH';
  if (sorted.length === 0) {
    overallRisk = 'HIGH';
  } else if (sorted[0].score >= 70) {
    overallRisk = 'LOW';
  } else if (sorted[0].score >= 40) {
    overallRisk = 'MEDIUM';
  } else {
    overallRisk = 'HIGH';
  }

  if (contradictions.length > 0) {
    riskFactors.push(`${contradictions.length} contradiction(s) identified`);
  }
  const highRiskCount = sorted.filter((p) => p.riskLevel === 'high').length;
  if (highRiskCount > 0) {
    riskFactors.push(`${highRiskCount} proposal(s) with high risk`);
  }
  const lowScoreCount = sorted.filter((p) => p.score < 50).length;
  if (lowScoreCount > 0) {
    riskFactors.push(`${lowScoreCount} proposal(s) with low score`);
  }

  if (contradictions.length > 0) {
    blockingIssues.push(
      `${contradictions.length} contradiction(s) require review`
    );
  }
  if (sorted.length === 0) {
    blockingIssues.push('No valid proposals available');
  }

  return {
    overallRisk,
    riskFactors,
    blockingIssues: blockingIssues.length > 0 ? blockingIssues : ['None'],
  };
}

function generateJustification(topProposal, contradictions, useModelResolver) {
  const parts = [];

  if (topProposal && topProposal.model) {
    const modelCheck = isValidModelFormat(topProposal.model);
    if (modelCheck.valid) {
      parts.push(
        `✅ Modelo "${topProposal.model}" validated ${modelCheck.reason}`
      );
    } else {
      parts.push(
        `⚠️ Modelo "${topProposal.model}" requires fallback`
      );
    }
  }

  if (topProposal && topProposal.riskLevel) {
    parts.push(`⚠️ Risk level: ${topProposal.riskLevel}`);
  }

  if (topProposal && topProposal.confidence !== undefined) {
    parts.push(
      `📊 Confidence: ${(topProposal.confidence * 100).toFixed(0)}%`
    );
  }

  if (useModelResolver) {
    parts.push('🧠 Evaluated with model resolver active');
  } else {
    parts.push('📋 Using default model fallback configuration');
  }

  if (contradictions.length > 0) {
    parts.push(`⚠️ ${contradictions.length} contradiction(s) identified`);
  }

  return parts.join('. ');
}

function generateDecisionReport(validProposals, contradictions, useModelResolver) {
  const sorted = validProposals
    .map((p) => ({ ...p, score: scoreProposal(p) }))
    .sort((a, b) => b.score - a.score);

  const top = sorted[0];

  let status = 'RECOMMENDATION';
  if (sorted.length === 0) {
    status = 'INSUFFICIENT_DATA';
  } else if (top.score < 40) {
    status = 'LOW_CONFIDENCE';
  } else if (contradictions.filter((c) => c.impact === 'high').length >= 2) {
    status = 'CONFLICT';
  }

  let acceptedModel = null;
  let confidenceScore = 0;
  let recommendation = null;
  let blockers = [];

  if (sorted.length === 0) {
    blockers.push('No valid proposals available');
  } else if (top.score < 40) {
    blockers.push(`Top proposal score (${top.score}) below threshold 40`);
  }

  const criticalContradictions = contradictions.filter(
    (c) => c.impact === 'high'
  );
  if (criticalContradictions.length >= 2) {
    blockers.push(
      `${criticalContradictions.length} high-impact contradiction(s) detected`
    );
  }

  if (top) {
    acceptedModel = top.model;
    confidenceScore = top.score;
    recommendation = {
      role: top.role,
      model: top.model,
      reason: top.reason || 'Mejor combinación de disponibilidad, riesgo y cobertura',
      alternatives: sorted.slice(1, 3).map((p, i) => ({
        model: p.model,
        role: p.role,
        reason: p.reason || `Alternativa ${i + 1}`,
        score: p.score,
      })),
      justification: generateJustification(top, contradictions, useModelResolver),
    };
  }

  const report = {
    status,
    timestamp: new Date().toISOString(),
    totalProposals: sorted.length,
    acceptedModel,
    confidenceScore,
    recommendation,
    riskAssessment: assessRisks(sorted, contradictions),
    blockers,
    details: {
      allScores: sorted.map((p) => ({
        role: p.role,
        model: p.model,
        score: p.score,
        confidence: p.confidence,
        riskLevel: p.riskLevel,
      })),
    },
  };

  return report;
}

function formatReport(report) {
  const lines = [];
  lines.push(chalk.bold.cyan('\n🔍 G360 Evaluator Report'));
  lines.push(
    chalk.gray(`Generated: ${new Date(report.timestamp).toLocaleString()}`)
  );
  lines.push(chalk.gray(`Total proposals: ${report.totalProposals}`));
  lines.push('');

  const statusColors = {
    RECOMMENDATION: chalk.green,
    CONFLICT: chalk.red,
    INSUFFICIENT_DATA: chalk.yellow,
    BLOCKED: chalk.red,
    LOW_CONFIDENCE: chalk.magenta,
  };
  const statusColor = statusColors[report.status] || chalk.white;
  lines.push(chalk.bold(`Status: ${statusColor(report.status)}`));
  lines.push('');

  if (
    report.status === 'RECOMMENDATION' &&
    report.recommendation
  ) {
    const rec = report.recommendation;
    lines.push(chalk.bold.cyan('\n🏆 Recommended Selection:'));
    lines.push(chalk.gray(`  Role: ${rec.role}`));
    lines.push(chalk.gray(`  Model: ${rec.model}`));
    if (rec.reason) {
      lines.push(chalk.gray(`  Reason: ${rec.reason}`));
    }
    if (rec.alternatives && rec.alternatives.length > 0) {
      lines.push(chalk.gray('  Alternatives:'));
      for (const alt of rec.alternatives) {
        lines.push(
          chalk.gray(`    - ${alt.model} (score: ${alt.score}) - ${alt.reason}`)
        );
      }
    }
    if (rec.justification) {
      lines.push(chalk.gray(`  Justification: ${rec.justification}`));
    }
  }

  if (report.riskAssessment) {
    const riskColors = { LOW: chalk.green, MEDIUM: chalk.yellow, HIGH: chalk.red };
    const riskColor = riskColors[report.riskAssessment.overallRisk] || chalk.white;
    lines.push(
      chalk.bold(
        `\n⚠️ Risk Assessment: ${riskColor(report.riskAssessment.overallRisk)}`
      )
    );
    if (report.riskAssessment.riskFactors.length > 0) {
      lines.push(chalk.gray('  Risk factors:'));
      for (const factor of report.riskAssessment.riskFactors) {
        lines.push(chalk.gray(`    • ${factor}`));
      }
    }
    if (
      report.riskAssessment.blockingIssues &&
      report.riskAssessment.blockingIssues[0] !== 'None'
    ) {
      lines.push(chalk.red('  Blocking issues:'));
      for (const issue of report.riskAssessment.blockingIssues) {
        lines.push(chalk.red(`    • ${issue}`));
      }
    }
  }

  lines.push(
    chalk.bold(
      `\n📊 All Proposals Evaluated (${report.details.allScores.length})`
    )
  );
  for (const p of report.details.allScores) {
    const scoreBar = '█'.repeat(Math.round(p.score / 5));
    lines.push(
      chalk.gray(
        `  [${p.role}] ${p.model}: ${p.score}/100 ${scoreBar} ${p.riskLevel || '—'}${
          p.confidence !== undefined ? ` confidence: ${(p.confidence * 100).toFixed(0)}%` : ''
        }`
      )
    );
  }

  if (report.blockers && report.blockers.length > 0) {
    lines.push(chalk.red('\n❌ Blockers:'));
    for (const blocker of report.blockers) {
      lines.push(chalk.red(`  • ${blocker}`));
    }
  }

  lines.push('');
  return lines.join('\n');
}

function loadProposals(proposalsPath) {
  let proposals = [];

  if (proposalsPath) {
    const filePath = path.resolve(proposalsPath);
    if (!fs.existsSync(filePath)) {
      throw new Error(`File not found: ${proposalsPath}`);
    }
    const fileContent = fs.readJsonSync(filePath);
    if (Array.isArray(fileContent)) {
      proposals = fileContent;
    } else {
      proposals = [fileContent];
    }
  } else {
    const reportsDir = path.join(process.cwd(), 'reports');
    const foundFiles = [];
    if (fs.existsSync(reportsDir)) {
      for (const file of fs.readdirSync(reportsDir)) {
        if (file.endsWith('.json')) {
          foundFiles.push(path.join(reportsDir, file));
        }
      }
    }
    for (const file of foundFiles) {
      try {
        const content = fs.readJsonSync(file);
        if (content && (content.role || content.model)) {
          proposals.push(content);
        }
      } catch (error) {
        // Archivo inválido: se salta con degradación graciosa
        console.log(chalk.yellow(`⚠️ Could not parse ${file}: ${error.message}`));
      }
    }
  }

  return proposals;
}

async function evaluator(options) {
  const opts = options || {};
  const { proposals: proposalsPath, dryRun = false } = opts;
  const useModelResolver =
    opts['use-model-resolver'] === true || opts.useModelResolver === true;

  const envelope = {
    contradictions: [],
    validationErrors: [],
  };

  try {
    const configRoles = loadConfigRoles();
    const proposals = loadProposals(proposalsPath);

    const validProposals = [];
    const validationErrors = [];
    for (const prop of proposals) {
      const result = evaluateProposal(prop, configRoles);
      if (result.valid) {
        validProposals.push(prop);
      } else {
        validationErrors.push(...result.errors);
      }
    }

    const contradictions = detectContradictions(validProposals);
    const report = generateDecisionReport(
      validProposals,
      contradictions,
      useModelResolver
    );

    let modelResolution;
    if (useModelResolver) {
      modelResolution = {};
      for (const prop of validProposals) {
        if (prop && prop.role && !(prop.role in modelResolution)) {
          modelResolution[prop.role] = resolveModel(prop.role);
        }
      }
    }

    Object.assign(envelope, report, {
      contradictions,
      validationErrors,
    });

    if (useModelResolver) {
      envelope.modelResolution = modelResolution;
    }

    if (dryRun) {
      console.log(chalk.cyan('\n🔍 DRY-RUN MODE — Preview only\n'));
      console.log(formatReport(report));
      console.log(
        chalk.gray(
          '\n[dry-run] No decisions were executed. Use without --dry-run to apply.'
        )
      );
      return envelope;
    }

    console.log(formatReport(report));

    if (report.status === 'RECOMMENDATION' && report.recommendation) {
      const rec = report.recommendation;
      console.log(chalk.gray('\n💡 Recommendation:'));
      console.log(
        chalk.gray(`   Select model: ${rec.model} for role: ${rec.role}`)
      );
      if (rec.alternatives && rec.alternatives.length > 0) {
        console.log(chalk.gray('   Consider alternatives:'));
        for (const alt of rec.alternatives) {
          console.log(
            chalk.gray(`     • ${alt.model} (reason: ${alt.reason})`)
          );
        }
      }
    }

    if (report.blockers && report.blockers.length > 0) {
      console.log(chalk.red('\n⚠️ Action required:'));
      for (const blocker of report.blockers) {
        console.log(chalk.red(`   • ${blocker}`));
      }
    }

    return envelope;
  } catch (error) {
    console.error(chalk.red(`\n❌ Evaluator error: ${error.message}`));
    console.error(chalk.red(error.stack));
    throw error;
  }
}

export { evaluator, loadConfigRoles };
