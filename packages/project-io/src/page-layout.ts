/** Page frontmatter reader for the v1/v2 page layout protocol. */
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

import { PageSchema, PageV2Schema, type Page, type PageV2 } from '@psb/core-schema';

import { errorMessage } from './atomic.js';
import { ProjectFileError } from './errors.js';
import { readFrontMatter, readFrontMatterBody } from './frontmatter.js';
import { pagesDirPath } from './paths.js';
import { ID_PATTERN } from './project.js';

export type PageDocument =
  | {
      kind: 'v1';
      path: string;
      rawText: string;
      frontmatter: Record<string, unknown>;
      body: string;
      value: Page;
    }
  | {
      kind: 'v2';
      path: string;
      rawText: string;
      frontmatter: Record<string, unknown>;
      body: string;
      value: PageV2;
    };

function parseFrontmatter(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ProjectFileError(path, 'invalid-shape', 'page frontmatter must be an object');
  }
  return value as Record<string, unknown>;
}

/** Read one page without rewriting unknown v1 fields or its Markdown body. */
export async function readPageDocument(root: string, pageId: string): Promise<PageDocument> {
  if (!ID_PATTERN.test(pageId)) {
    throw new ProjectFileError(pagesDirPath(root), 'invalid-shape', 'page id must be a valid ULID');
  }
  const path = join(pagesDirPath(root), `${pageId}.md`);
  let rawText: string;
  try {
    rawText = await readFile(path, 'utf8');
  } catch (error) {
    throw new ProjectFileError(path, 'unreadable', errorMessage(error));
  }

  const frontmatter = parseFrontmatter(readFrontMatter(rawText), path);
  const body = readFrontMatterBody(rawText);
  if ('layout' in frontmatter) {
    const parsed = PageV2Schema.safeParse(frontmatter);
    if (!parsed.success) {
      throw new ProjectFileError(path, 'invalid-shape', JSON.stringify(parsed.error.issues));
    }
    return { kind: 'v2', path, rawText, frontmatter, body, value: parsed.data };
  }

  const parsed = PageSchema.safeParse(frontmatter);
  if (!parsed.success) {
    throw new ProjectFileError(path, 'invalid-shape', JSON.stringify(parsed.error.issues));
  }
  return { kind: 'v1', path, rawText, frontmatter, body, value: parsed.data };
}

/** Read all page files in lexical filename order for deterministic migration plans. */
export async function readPageDocuments(root: string): Promise<PageDocument[]> {
  let names: string[];
  try {
    names = await readdir(pagesDirPath(root));
  } catch (error) {
    throw new ProjectFileError(pagesDirPath(root), 'unreadable', errorMessage(error));
  }
  const pageNames = names.filter((name) => name.toLowerCase().endsWith('.md')).sort();
  const pages: PageDocument[] = [];
  for (const name of pageNames) {
    pages.push(await readPageDocument(root, name.slice(0, -3)));
  }
  return pages;
}
