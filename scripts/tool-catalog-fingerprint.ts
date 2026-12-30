import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const sources = [
  'src/toolDefinitions.ts',
  'src/flywheelTools.ts',
  'src/toolProfiles.ts',
  'src/authorizationPolicy.ts',
  'src/contractTools.ts',
  'src/runBootstrap.ts',
  'src/claudeDirectoryTools.ts',
  'src/claudeCodeStart.ts',
  'src/workflowTools.ts',
  'src/generated/scaffoldWorkflow.ts',
  'src/generated/entityVocabulary.ts',
  'src/generated/artifactProofInput.ts',
  'src/generated/taskPrediction.ts',
  'src/generated/metricObserverRegistrationPolicy.ts',
  'src/receiptOperationTools.ts',
  'src/portableReceiptInput.ts',
  'src/widgetOperations.ts',
  'src/widgetToolContract.ts',
  'src/panelSurface.ts',
  'src/publicOperationContracts.ts',
  'scripts/generate-tool-catalog.ts',
  'scripts/tool-catalog-fingerprint.ts',
];

export function toolCatalogFingerprint(): string {
  const root = new URL('../', import.meta.url);
  const hash = createHash('sha256');
  for (const file of sources) hash.update(readFileSync(new URL(file, root)));
  return hash.digest('hex').slice(0, 16);
}
