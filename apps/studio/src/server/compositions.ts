import { readdir } from 'node:fs/promises';
import { PageCompositionSchema, PageV2Schema } from '@psb/core-schema';
import {
  ID_PATTERN,
  compositionsDirPath,
  readComposition,
  readPageDocument,
  readProjectDocument,
  writeComposition,
} from '@psb/project-io';
import { validateBlockPageDraft, withWriteLock } from '@psb/skill-cli';
import { computeManifestDigest, validateParamsValue } from '@psb/skill-cli';
import type { KernelDeps } from '@psb/skill-cli';
import { readProductionCatalog } from './catalog.js';
import type { StudioCatalogValue } from './catalog.js';
import { failureOf, ioFailure, preconditionFailure, schemaFailure } from './state.js';
import type { StudioFailure } from './types.js';

type Result<T> = { readonly ok: true; readonly value: T } | StudioFailure;

export async function withUserCompositions(
  root: string | null,
  catalog: StudioCatalogValue,
): Promise<Result<StudioCatalogValue>> {
  if (root === null) return { ok: true, value: catalog };
  let names: string[];
  try {
    names = (await readdir(compositionsDirPath(root)))
      .filter((name) => name.endsWith('.json'))
      .sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { ok: true, value: catalog };
    return ioFailure(error);
  }
  const families = catalog.families.map((family) => ({
    ...family,
    compositions: [...family.compositions],
  }));
  try {
    for (const name of names) {
      const recipe = await readComposition(root, name.slice(0, -5));
      const family = families.find((entry) => entry.id === recipe.styleFamilyId);
      if (family === undefined) continue;
      const valid = recipe.entries.every((entry) => {
        const block = family.blocks.find(
          (block) => block.blockId === entry.blockId && block.version === entry.blockVersion,
        );
        const variant = block?.manifest.variants.find((variant) => variant.id === entry.variantId);
        return (
          block !== undefined &&
          variant?.paramsSchema !== undefined &&
          recipe.pageKinds.every((kind) => block.manifest.pageKinds.includes(kind)) &&
          validateParamsValue(variant.paramsSchema, entry.params) &&
          Object.entries(entry.bindingSlots).every(([name, slot]) =>
            block.manifest.inputs.some(
              (input) =>
                input.name === name &&
                (input.type === slot.type ||
                  (input.type === 'text' && slot.type === 'entity-field') ||
                  (['works', 'collection'].includes(input.type) &&
                    ['works', 'collection'].includes(slot.type))),
            ),
          )
        );
      });
      if (!valid) return preconditionFailure('invalid-state', 'compositions/' + name);
      family.compositions.push({
        compositionId: recipe.id,
        version: recipe.version,
        digest: computeManifestDigest(recipe),
        recipe,
      });
    }
    return { ok: true, value: { ...catalog, families } };
  } catch (error) {
    return ioFailure(error);
  }
}

export async function saveUserComposition(
  root: string | null,
  input: { pageId: string; name: string; layout: unknown },
  deps: KernelDeps,
): Promise<Result<{ id: string }>> {
  if (root === null) return preconditionFailure('not-a-project');
  if (!ID_PATTERN.test(input.pageId)) return preconditionFailure('invalid-state', 'pageId');
  const locked = await withWriteLock(
    root,
    { appVersion: deps.appVersion },
    { waitSeconds: 0, purpose: 'block-project' },
    async (): Promise<Result<{ id: string }>> => {
      try {
        const project = await readProjectDocument(root);
        if (!project.ok || project.value.kind !== 'v2') return preconditionFailure('invalid-state');
        const projectValue = project.value.value;
        const document = await readPageDocument(root, input.pageId);
        const parsed = PageV2Schema.safeParse({ ...document.value, layout: input.layout });
        if (!parsed.success) return schemaFailure('layout', parsed.error);
        if (parsed.data.layout.blocks.some((block) => block.source !== 'design'))
          return preconditionFailure('invalid-state');
        const validation = await validateBlockPageDraft(root, parsed.data, {
          toolVersion: deps.appVersion,
          ...(deps.productionStyleFamilyRoots === undefined
            ? {}
            : { productionStyleFamilyRoots: deps.productionStyleFamilyRoots }),
        });
        if (!validation.ok) return failureOf(validation.failure);
        const catalog = await readProductionCatalog(deps.productionStyleFamilyRoots ?? []);
        if (!catalog.ok) return catalog;
        const references = parsed.data.layout.blocks.flatMap((block) =>
          block.source === 'design' ? [block.family ?? projectValue.site.styleFamily] : [],
        );
        const reference = references[0] ?? projectValue.site.styleFamily;
        if (reference === null || references.some((entry) => entry?.digest !== reference.digest))
          return preconditionFailure('invalid-state');
        const family = catalog.value.families.find((entry) => entry.digest === reference.digest);
        if (family === undefined) return preconditionFailure('invalid-state');
        const id = deps.newId();
        const recipe = PageCompositionSchema.parse({
          schemaVersion: 1,
          id,
          version: '1.0.0',
          styleFamilyId: family.id,
          name: { [projectValue.site.sourceLocale]: input.name },
          preview: '',
          pageKinds: [parsed.data.kind],
          entries: parsed.data.layout.blocks.map((block, index) => ({
            key: 'block-' + index,
            blockId: block.blockId,
            blockVersion: block.blockVersion,
            variantId: block.variantId,
            params: block.params,
            bindingSlots:
              block.source !== 'design'
                ? {}
                : Object.fromEntries(
                    (
                      family.blocks.find(
                        (entry) =>
                          entry.blockId === block.blockId && entry.version === block.blockVersion,
                      )?.manifest.inputs ?? []
                    )
                      .filter((input) => input.type !== 'context')
                      .map((input) => [input.name, { type: input.type, required: input.required }]),
                  ),
          })),
          chrome: parsed.data.layout.chrome,
        });
        await writeComposition(root, recipe);
        return { ok: true, value: { id } };
      } catch (error) {
        return ioFailure(error);
      }
    },
  );
  return locked.ok ? locked.value : failureOf(locked.failure);
}
