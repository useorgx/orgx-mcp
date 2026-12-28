/**
 * The two maskers. Each misses names that the other finds (see ../README.md).
 * Both run on CPU from files baked into the image.
 */
import { env, pipeline } from '@huggingface/transformers';
import { people, placed } from './find.mjs';

env.cacheDir = process.env.MODEL_DIR ?? './models';

const MODELS = [
  {
    // OpenAI Privacy Filter, Apache 2.0: names, addresses, leftover secrets.
    id: 'openai/privacy-filter',
    revision: '7ffa9a043d54d1be65afb281eddf0ffbe629385b',
    dtype: 'q4',
    read: async (run, text) =>
      placed(text, (await run(text, { aggregation_strategy: 'simple' })).map((span) => ({ label: span.entity_group, word: span.word }))),
  },
  {
    // dslim/bert-base-NER in ONNX form, MIT: people only. Its places and
    // companies are left alone, because work is unreadable without them.
    id: 'Xenova/bert-base-NER',
    revision: '8e892123e8b7c2c0c2bd1dcb598b7d244c4e53aa',
    dtype: 'q8',
    read: async (run, text) =>
      people(text, await run(text, { ignore_labels: [] })).map((name) => ({ label: 'private_person', text: name })),
  },
];

/** Loads both. Only the image build may download (`allowDownload`). */
export async function loadModels({ allowDownload = false } = {}) {
  env.allowRemoteModels = allowDownload;
  return Promise.all(
    MODELS.map(async ({ id, revision, dtype, read }) => {
      const run = await pipeline('token-classification', id, { revision, dtype, device: 'cpu' });
      return (text) => read(run, text);
    }),
  );
}
