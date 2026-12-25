import { ModuleSchema } from '@psb/core-schema';
import type {
  Binding,
  BlockContentRequirement,
  BlockInputContract,
  BlockResourceView,
  BlockInstance,
  BlockSourceSnapshot,
  Diagnostic,
  PageV2,
  ResolveBlockOptions,
  ResolvedBlock,
  ResolvedBlockInput,
  ResolvedPageBlocks,
} from '@psb/core-schema';

import { BlockDependencies, blockSnapshotDigest, valueDigest } from './block-dependencies.js';
import {
  acknowledgementContentSnapshot,
  legacyCatalogMetadata,
  localized,
  matchLocalizedTargetOnly,
  resolveBinding,
  resolveEntityTitle,
  resolveFooterLinks,
  resolveLinkTarget,
} from './block-inputs.js';
import { diagnostic } from './diagnostics.js';

function findResource(
  instance: BlockInstance,
  snapshot: BlockSourceSnapshot,
): BlockResourceView | undefined {
  if (instance.source === 'system') return undefined;
  const candidates = snapshot.resources.filter(
    (resource) =>
      (instance.source === 'project'
        ? resource.origin === 'project'
        : resource.origin !== 'project') &&
      resource.blockId === instance.blockId &&
      resource.blockVersion === instance.blockVersion &&
      resource.variantId === instance.variantId,
  );
  if (instance.source === 'project') {
    return candidates[0];
  }
  const family = instance.family ?? snapshot.project.site.styleFamily;
  if (family === null) return undefined;
  return (
    candidates.find(
      (resource) =>
        resource.styleFamilyId === family.id &&
        resource.familyVersion === family.version &&
        (resource.familyDigest === family.digest ||
          (instance.family === undefined && resource.familyDigest === undefined)),
    ) ??
    // Retain the existing incompatible-family diagnostic for default-family snapshots.
    (instance.family === undefined && candidates.length === 1 ? candidates[0] : undefined)
  );
}

function compatibleBinding(contract: BlockInputContract, binding: Binding): boolean {
  if (contract.type === 'collection' || contract.type === 'works')
    return binding.type === 'collection' || binding.type === 'works';
  if (contract.type === 'context') return binding.type === 'current-work';
  if (contract.type === 'text') return binding.type === 'text' || binding.type === 'entity-field';
  return contract.type === binding.type;
}

function resolveInstance(
  page: PageV2,
  instance: BlockInstance,
  snapshot: BlockSourceSnapshot,
  options: ResolveBlockOptions,
): ResolvedBlock {
  const diagnostics: Diagnostic[] = [];
  const dependencies = new BlockDependencies(snapshot, options.sha256Hex);
  const inputs: Record<string, ResolvedBlockInput> = {};
  let params = instance.params;
  let neutralInsufficient = false;
  let neutralEmpty = false;
  const emit = (code: Diagnostic['code'], values: Diagnostic['params']): void => {
    const params: Diagnostic['params'] =
      code === 'block.binding_missing'
        ? { ...values, blockId: instance.blockId }
        : { ...values, blockId: instance.blockId, instanceId: instance.instanceId };
    diagnostics.push(diagnostic(code, { kind: 'page', id: page.id }, params));
  };
  const addInput = (
    name: string,
    binding: Binding,
    contract: Pick<BlockInputContract, 'expand' | 'required' | 'role'> = {
      required: true,
      role: 'content',
    },
    requirement: BlockContentRequirement = {},
  ): void => {
    const inputDependencies = new BlockDependencies(snapshot, options.sha256Hex);
    inputDependencies.add(
      'content',
      `content/pages/${page.id}/instances/${instance.instanceId}/inputs/${name}`,
      binding,
    );
    const before = diagnostics.length;
    const resolved = resolveBinding(
      {
        snapshot,
        page,
        instance,
        options,
        inputName: name,
        dependencies: inputDependencies,
        diagnostics,
      },
      binding,
      contract,
    );
    const closed = inputDependencies.finish();
    const acknowledgementDigest = valueDigest(
      {
        blockId: instance.blockId,
        blockVersion: instance.blockVersion,
        variantId: instance.variantId,
        params,
        resourceDigest: resource?.digest ?? 'system',
        adapterVersion: resource?.adapterVersion ?? 'system',
        binding,
        contentSnapshot: acknowledgementContentSnapshot(
          snapshot,
          closed,
          binding,
          resolved.count,
          options.currentWorkId,
        ),
        requirement,
      },
      options.sha256Hex,
    );
    let status: ResolvedBlockInput['status'] = 'ready';
    if (diagnostics.slice(before).some((item) => item.severity === 'error')) status = 'missing';
    else if (resolved.count === 0) {
      status = 'empty';
      if (contract.role === 'content' && (contract.required || requirement.empty === 'neutral')) {
        neutralEmpty = true;
        emit('block.empty', { inputName: name, mode: 'neutral-empty' });
      }
    } else if (requirement.maxItems !== undefined && resolved.count > requirement.maxItems) {
      status = 'overflow';
      emit('block.overflow', {
        inputName: name,
        actual: resolved.count,
        max: requirement.maxItems,
      });
    } else if (requirement.minItems !== undefined && resolved.count < requirement.minItems) {
      status = 'insufficient';
      const fallback = instance.source !== 'system' ? instance.fallbacks?.[name] : undefined;
      const permitted = requirement.insufficient === 'neutral-insufficient';
      if (permitted && fallback?.acknowledgedDigest === acknowledgementDigest)
        neutralInsufficient = true;
      else {
        emit('block.content_insufficient', {
          inputName: name,
          actual: resolved.count,
          min: requirement.minItems,
        });
        if (fallback !== undefined)
          emit('block.fallback_unconfirmed', {
            inputName: name,
            reason: permitted ? 'digest-mismatch' : 'not-authorized',
          });
      }
    } else if (
      requirement.preferredItems !== undefined &&
      resolved.count < requirement.preferredItems
    )
      status = 'preferred-shortfall';
    inputs[name] = {
      type: binding.type,
      value: resolved.value,
      count: resolved.count,
      ...(resolved.format === undefined ? {} : { format: resolved.format }),
      status,
      acknowledgementDigest,
      dependencies: closed,
    };
    dependencies.merge(closed);
  };

  const resource = findResource(instance, snapshot);
  dependencies.add(
    'content',
    `content/pages/${page.id}/instances/${instance.instanceId}/definition`,
    {
      source: instance.source,
      blockId: instance.blockId,
      blockVersion: instance.blockVersion,
      variantId: instance.variantId,
      ...(instance.source === 'design' && instance.family !== undefined
        ? { family: instance.family }
        : {}),
      params: instance.params,
      fallbacks: instance.source !== 'system' ? (instance.fallbacks ?? {}) : {},
      ...(instance.source !== 'system' && instance.surface !== undefined
        ? { surface: instance.surface }
        : {}),
      ...(instance.source !== 'system' && instance.clickAction !== undefined
        ? { clickAction: instance.clickAction }
        : {}),
      ...(instance.source !== 'system' && instance.blockLink !== undefined
        ? { blockLink: instance.blockLink }
        : {}),
    },
  );
  if (instance.source === 'system') {
    if (instance.blockId === 'system.legacy-body') {
      if (typeof instance.legacyPayload !== 'string')
        emit('block.params_invalid', { field: 'legacyPayload', reason: 'body-shape' });
      else
        addInput('body', {
          type: 'text',
          value: { [snapshot.project.site.sourceLocale]: instance.legacyPayload },
        });
    } else {
      const parsed = ModuleSchema.safeParse(instance.legacyPayload);
      if (!parsed.success)
        emit('block.params_invalid', { field: 'legacyPayload', reason: 'module-shape' });
      else {
        const module = parsed.data;
        addInput(
          'title',
          {
            type: 'text',
            value: {
              [snapshot.project.site.sourceLocale]: module.type === 'catalog' ? '' : module.title,
            },
          },
          { required: false, role: 'content' },
        );
        if (module.type === 'catalog') {
          if (module.entries.length === 0) addInput('entries', { type: 'links', entries: [] });
          const legacyModules = page.layout.blocks.filter(
            (block) => block.source === 'system' && block.blockId === 'system.legacy-module',
          );
          module.entries.forEach((entry, index) => {
            const name = `entry-${String(index)}`;
            const label = { [snapshot.project.site.sourceLocale]: entry.title };
            const target = entry.target;
            const targetInstance =
              target.kind === 'section' ? legacyModules[target.index] : undefined;
            if (target.kind === 'page')
              addInput(name, {
                type: 'links',
                entries: [{ label, target: { type: 'page', pageId: target.pageId } }],
              });
            else if (targetInstance !== undefined)
              addInput(name, {
                type: 'links',
                entries: [
                  {
                    label,
                    target: {
                      type: 'block-anchor',
                      pageId: page.id,
                      instanceId: targetInstance.instanceId,
                    },
                  },
                ],
              });
            else
              emit('block.binding_missing', {
                inputName: name,
                entityId: target.kind === 'section' ? String(target.index) : '',
                kind: 'legacy-section',
              });
            if (entry.imageAssetId !== null)
              addInput(
                `${name}-image`,
                { type: 'assets', assetIds: [entry.imageAssetId] },
                { required: false, role: 'decoration' },
              );
            addInput(
              `${name}-intro`,
              { type: 'text', value: { [snapshot.project.site.sourceLocale]: entry.intro } },
              { required: false, role: 'content' },
            );
            const metadataDependencies = new BlockDependencies(snapshot, options.sha256Hex);
            const metadata = legacyCatalogMetadata(
              {
                snapshot,
                page,
                instance,
                options,
                inputName: name,
                dependencies: metadataDependencies,
                diagnostics,
              },
              entry,
            );
            metadataDependencies.add(
              'content',
              `content/pages/${page.id}/instances/${instance.instanceId}/${name}/metadata`,
              metadata,
            );
            const closed = metadataDependencies.finish();
            inputs[`${name}-metadata`] = {
              type: 'legacy',
              value: metadata,
              count: 1,
              status: 'ready',
              acknowledgementDigest: closed.digest,
              dependencies: closed,
            };
            dependencies.merge(closed);
          });
        } else {
          const binding: Binding =
            module.source.mode === 'fixed'
              ? { type: 'works', workIds: module.source.workIds }
              : {
                  type: 'collection',
                  collectionId: module.source.collectionId,
                  includeDescendants: module.source.includeDescendants,
                  selection: 'all',
                };
          addInput('works', binding, { expand: 'members', required: true, role: 'content' });
          if (module.type === 'section')
            addInput(
              'intro',
              {
                type: 'text',
                value: Object.fromEntries(
                  Object.entries(module.intro).filter(
                    (entry): entry is [string, string] => entry[1] !== undefined,
                  ),
                ),
              },
              { required: false, role: 'content' },
            );
        }
      }
    }
  } else if (resource === undefined) emit('block.incompatible', { reason: 'resource-missing' });
  else {
    if (instance.source === 'design') {
      const family = instance.family ?? snapshot.project.site.styleFamily;
      if (
        family === null ||
        resource.styleFamilyId !== family.id ||
        resource.familyVersion !== family.version ||
        (resource.familyDigest !== undefined && resource.familyDigest !== family.digest)
      )
        emit('block.incompatible', { reason: 'family' });
    }
    if (!resource.pageKinds.includes(page.kind))
      emit('block.incompatible', { reason: 'page-kind' });
    if (resource.admission !== 'production-approved' && options.purpose !== 'review')
      emit('block.incompatible', { reason: 'review-only' });
    const parsed = resource.resolveParams(instance.params);
    if (parsed.ok) params = parsed.value;
    else
      for (const field of parsed.fields) emit('block.params_invalid', { field, reason: 'schema' });
    dependencies.add(
      'templates',
      instance.source === 'project'
        ? `blocks/${instance.blockId}/${instance.blockVersion}/${instance.variantId}/contract`
        : `templates/blocks/${instance.family === undefined ? '' : instance.family.digest + '/'}${instance.blockId}/${instance.blockVersion}/${instance.variantId}/contract`,
      {
        digest: resource.digest,
        adapterVersion: resource.adapterVersion,
        inputs: resource.inputs,
        contentRequirements: resource.contentRequirements,
        ...(resource.header === undefined ? {} : { header: resource.header }),
        ...(resource.defaultClickAction === undefined
          ? {}
          : { defaultClickAction: resource.defaultClickAction }),
      },
    );
    for (const file of resource.files) {
      if (file.scope !== 'templates') emit('block.incompatible', { reason: 'resource-scope' });
      else dependencies.file(file);
    }
    for (const name of Object.keys(instance.bindings)) {
      if (!resource.inputs.some((contract) => contract.name === name))
        emit('block.incompatible', { reason: `unknown-input:${name}` });
    }
    for (const contract of resource.inputs) {
      const binding = instance.bindings[contract.name];
      if (binding === undefined) {
        if (contract.required)
          emit('block.binding_missing', {
            inputName: contract.name,
            entityId: '',
            kind: 'binding',
          });
      } else if (!compatibleBinding(contract, binding))
        emit('block.incompatible', { reason: `input-type:${contract.name}` });
      else if (
        contract.fields !== undefined &&
        (binding.type === 'entity-field'
          ? !contract.fields.includes(binding.field)
          : binding.type === 'current-work' &&
            binding.fields.some((field) => !contract.fields?.includes(field)))
      )
        emit('block.incompatible', { reason: `input-field:${contract.name}` });
      else addInput(contract.name, binding, contract, resource.contentRequirements[contract.name]);
    }
  }
  const blockLinkHref =
    instance.source !== 'system' && instance.blockLink !== undefined
      ? resolveLinkTarget(
          {
            snapshot,
            page,
            instance,
            options,
            inputName: 'blockLink',
            dependencies,
            diagnostics,
          },
          instance.blockLink,
        )
      : null;
  const surface = instance.source !== 'system' ? instance.surface : undefined;
  const clickAction =
    instance.source !== 'system'
      ? (instance.clickAction ?? resource?.defaultClickAction)
      : undefined;
  const blockLink =
    instance.source !== 'system' && instance.blockLink !== undefined
      ? { target: instance.blockLink, href: blockLinkHref }
      : undefined;
  const closed = dependencies.finish();
  const state = diagnostics.some((item) => item.severity === 'error')
    ? 'blocked'
    : neutralInsufficient
      ? 'neutral-insufficient'
      : neutralEmpty
        ? 'neutral-empty'
        : 'ready';
  return {
    instanceId: instance.instanceId,
    source: instance.source,
    blockId: instance.blockId,
    blockVersion: instance.blockVersion,
    variantId: instance.variantId,
    ...(resource === undefined
      ? {}
      : {
          resourceDigest: resource.digest,
          ...(resource.familyDigest === undefined ? {} : { familyDigest: resource.familyDigest }),
        }),
    params,
    inputs,
    ...(surface === undefined ? {} : { surface }),
    ...(clickAction === undefined ? {} : { clickAction }),
    ...(blockLink === undefined ? {} : { blockLink }),
    state,
    dependencies: closed,
    inputDigest: closed.digest,
    diagnostics,
  };
}

export function resolvePageBlocks(
  page: PageV2,
  snapshot: BlockSourceSnapshot,
  options: ResolveBlockOptions,
): ResolvedPageBlocks {
  const dependencies = new BlockDependencies(snapshot, options.sha256Hex);
  const diagnostics: Diagnostic[] = [];
  if (!snapshot.project.site.locales.includes(options.locale))
    diagnostics.push(
      diagnostic(
        'project.locale_not_declared',
        { kind: 'project', id: 'project' },
        { locale: options.locale, declared: snapshot.project.site.locales, path: 'project.json' },
      ),
    );
  dependencies.add('content', `content/pages/${page.id}/layout`, {
    id: page.id,
    kind: page.kind,
    title: resolveEntityTitle(
      page.title,
      page.titleLocalized,
      options.locale,
      snapshot.project.site.sourceLocale,
    ),
    intro: localized(page.intro, options.locale, snapshot.project.site.sourceLocale),
    chrome: page.layout.chrome,
    ...(page.layout.pageHeading === undefined ? {} : { pageHeading: page.layout.pageHeading }),
    instances: page.layout.blocks.map((instance) => instance.instanceId),
    withdrawn: page.withdrawn,
  });
  dependencies.add('project', 'project/site', {
    name: snapshot.project.site.name,
    author: snapshot.project.site.author,
    sourceLocale: snapshot.project.site.sourceLocale,
    locales: snapshot.project.site.locales,
    locale: options.locale,
    basePath: snapshot.project.site.basePath,
    params: snapshot.project.settings.params,
    ...(snapshot.project.settings.localeSwitcher === undefined
      ? {}
      : { localeSwitcher: snapshot.project.settings.localeSwitcher }),
    ...(snapshot.project.settings.mediaProtection === undefined
      ? {}
      : { mediaProtection: snapshot.project.settings.mediaProtection }),
    ...(snapshot.project.settings.defaultLightbox === undefined
      ? {}
      : { defaultLightbox: snapshot.project.settings.defaultLightbox }),
    ...(snapshot.project.site.theme === undefined ? {} : { theme: snapshot.project.site.theme }),
  });
  dependencies.add(
    'project',
    `project/addresses/${options.locale}/${page.id}`,
    snapshot.project.addresses[options.locale]?.[page.id] ?? null,
  );
  dependencies.add(
    'project',
    'project/navigation',
    snapshot.project.navigation
      .flatMap((item) => {
        const target = snapshot.pages.find((candidate) => candidate.id === item.pageId);
        const address = snapshot.project.addresses[options.locale]?.[item.pageId];
        if (
          target === undefined ||
          target.withdrawn ||
          target.kind === 'detail-preset' ||
          snapshot.exclude?.pageIds.includes(item.pageId) ||
          address === undefined
        )
          return [];
        return [
          {
            pageId: item.pageId,
            label:
              matchLocalizedTargetOnly(item.label, options.locale) ||
              matchLocalizedTargetOnly(target.titleLocalized, options.locale) ||
              localized(item.label, options.locale, snapshot.project.site.sourceLocale) ||
              resolveEntityTitle(
                target.title,
                target.titleLocalized,
                options.locale,
                snapshot.project.site.sourceLocale,
              ),
            order: item.order,
            address,
          },
        ];
      })
      .sort((left, right) => left.order - right.order),
  );
  dependencies.add(
    'project',
    'project/footer',
    localized(snapshot.project.site.footer, options.locale, snapshot.project.site.sourceLocale),
  );
  const resolvedFooterLinks = resolveFooterLinks(
    snapshot.project.site.footerLinks,
    options.locale,
    snapshot.project.site.sourceLocale,
  );
  if (resolvedFooterLinks.length > 0) {
    dependencies.add('project', 'project/footerLinks', resolvedFooterLinks);
  }
  const excluded = snapshot.exclude?.pageIds.includes(page.id) ?? false;
  dependencies.add('content', `content/pages/${page.id}/excluded`, excluded);
  const blocks =
    page.withdrawn || excluded
      ? []
      : page.layout.blocks.map((instance) => resolveInstance(page, instance, snapshot, options));
  const instances = new Set<string>();
  for (const block of blocks) {
    if (instances.has(block.instanceId))
      diagnostics.push(
        diagnostic(
          'block.incompatible',
          { kind: 'page', id: page.id },
          { blockId: block.blockId, instanceId: block.instanceId, reason: 'duplicate-instance' },
        ),
      );
    instances.add(block.instanceId);
    dependencies.merge(block.dependencies);
    diagnostics.push(...block.diagnostics);
  }
  const contentReady = !diagnostics.some((item) => item.severity === 'error');
  const productionResources = blocks.every(
    (block) =>
      block.source === 'system' ||
      snapshot.resources.some(
        (resource) =>
          (block.source === 'project'
            ? resource.origin === 'project'
            : resource.origin !== 'project') &&
          resource.blockId === block.blockId &&
          resource.blockVersion === block.blockVersion &&
          resource.variantId === block.variantId &&
          resource.digest === block.resourceDigest &&
          resource.familyDigest === block.familyDigest &&
          resource.admission === 'production-approved',
      ),
  );
  return {
    pageId: page.id,
    locale: options.locale,
    snapshotDigest: blockSnapshotDigest(snapshot, options.sha256Hex),
    blocks,
    dependencies: dependencies.finish(),
    diagnostics,
    contentReady,
    publishable: contentReady && productionResources,
  };
}
