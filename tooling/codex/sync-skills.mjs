#!/usr/bin/env node

import { cp, mkdir, readdir, readFile, rm } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const sourceRoot = join(root, 'skills');
const destinationRoot = join(root, '.agents', 'skills');
const checkOnly = process.argv.includes('--check');
const unknown = process.argv.slice(2).filter((argument) => argument !== '--check');

if (unknown.length > 0) {
  throw new Error(`Unknown arguments: ${unknown.join(' ')}`);
}

const skillNames = await listDirectories(sourceRoot);
if (skillNames.length === 0) throw new Error('No source skills were found.');

const problems = [];
for (const skillName of skillNames) {
  const source = join(sourceRoot, skillName);
  const destination = join(destinationRoot, skillName);
  const sourceFiles = await listFiles(source);
  if (!sourceFiles.includes('SKILL.md')) {
    throw new Error(`Source skill is missing SKILL.md: ${skillName}`);
  }

  if (checkOnly) {
    const destinationFiles = await listFiles(destination).catch((error) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    for (const file of difference(sourceFiles, destinationFiles)) {
      problems.push(`${skillName}/${file} is missing from .agents/skills`);
    }
    for (const file of difference(destinationFiles, sourceFiles)) {
      problems.push(`${skillName}/${file} is not present in skills`);
    }
    for (const file of sourceFiles.filter((name) => destinationFiles.includes(name))) {
      const [sourceBytes, destinationBytes] = await Promise.all([
        readFile(join(source, file)),
        readFile(join(destination, file)),
      ]);
      if (!sourceBytes.equals(destinationBytes)) {
        problems.push(`${skillName}/${file} differs from its source`);
      }
    }
    continue;
  }

  await rm(destination, { recursive: true, force: true });
  await mkdir(destinationRoot, { recursive: true });
  await cp(source, destination, { recursive: true, force: true, errorOnExist: false });
}

if (problems.length > 0) {
  throw new Error(`Codex Skill mirrors are out of sync:\n${problems.join('\n')}`);
}

if (checkOnly) {
  const actualManaged = await listDirectories(destinationRoot).catch((error) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  for (const staleSkill of difference(
    actualManaged.filter((name) => name.startsWith('base-screen-')),
    skillNames,
  )) {
    problems.push(`.agents/skills/${staleSkill} has no source under skills`);
  }
  if (problems.length > 0) {
    throw new Error(`Codex Skill mirrors are out of sync:\n${problems.join('\n')}`);
  }
  console.log(`Codex Skill mirrors match ${skillNames.length} source skills.`);
} else {
  console.log(`Synced ${skillNames.length} Codex Skills to .agents/skills.`);
}

async function listDirectories(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

async function listFiles(directory, prefix = '') {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const name = prefix === '' ? entry.name : join(prefix, entry.name);
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listFiles(path, name)));
    } else if (entry.isFile()) {
      files.push(name.replaceAll('\\', '/'));
    } else {
      throw new Error(`Unsupported file type in a Skill: ${relative(root, path)}`);
    }
  }
  return files.sort();
}

function difference(left, right) {
  const rightSet = new Set(right);
  return left.filter((value) => !rightSet.has(value));
}
