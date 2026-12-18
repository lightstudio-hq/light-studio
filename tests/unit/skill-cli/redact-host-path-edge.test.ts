import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  redactHostPath,
  type McpRuntimeContext,
} from '../../../packages/skill-cli/src/mcp/tools/shared.js';
import { makeDeps } from './helpers.js';

describe('redactHostPath sibling-prefix, drive-root, and URI boundaries', () => {
  it('redacts sibling directories sharing the ctx.root prefix and bare drive roots', () => {
    const serverRoot = join('D:', 'srv', 'sites', 'demo-site');
    const { deps } = makeDeps(serverRoot);
    const serverCtx: McpRuntimeContext = {
      root: serverRoot,
      quiet: true,
      serverMode: true,
      deps,
    };

    const siblingWin = redactHostPath('D:\\srv\\sites\\demo-site-other\\secret.json', serverCtx);
    expect(siblingWin).toBe('[redacted]');

    const posixRoot = '/srv/sites/demo-site';
    const posixCtx: McpRuntimeContext = {
      root: posixRoot,
      quiet: true,
      serverMode: true,
      deps,
    };
    const siblingPosix = redactHostPath('/srv/sites/demo-site-backup/secret.json', posixCtx);
    expect(siblingPosix).toBe('[redacted]');

    const bareDrive = redactHostPath('error at D:\\', serverCtx);
    expect(bareDrive).toBe('error at [redacted]');
  });

  it('redacts file:// host URIs cleanly without mangling file:// or https:// URLs via drive regex', () => {
    const posixCtx: McpRuntimeContext = {
      root: '/srv/sites/demo-site',
      quiet: true,
      serverMode: true,
      deps: makeDeps('/srv/sites/demo-site').deps,
    };

    expect(redactHostPath('file:///home/alice/secret.json', posixCtx)).toBe('file://[redacted]');
    expect(redactHostPath('file:///srv/sites/demo-site/project.json', posixCtx)).toBe(
      'file://./project.json',
    );
    expect(redactHostPath('file:///D:/secret/key.json', posixCtx)).toBe('file:///[redacted]');
    expect(redactHostPath('https://example.com/docs', posixCtx)).toBe('https://example.com/docs');
    expect(redactHostPath('http://127.0.0.1:4317/api/mcp', posixCtx)).toBe(
      'http://127.0.0.1:4317/api/mcp',
    );
    expect(redactHostPath('psb://site/theme-tokens', posixCtx)).toBe('psb://site/theme-tokens');
  });
});
