// What colors code. It is large, so the change viewer fetches it after the
// change is on the page: a change is readable without color, and gains it.

import refractor from 'refractor/core';
import bash from 'refractor/lang/bash';
import c from 'refractor/lang/c';
import cpp from 'refractor/lang/cpp';
import csharp from 'refractor/lang/csharp';
import css from 'refractor/lang/css';
import docker from 'refractor/lang/docker';
import go from 'refractor/lang/go';
import java from 'refractor/lang/java';
import javascript from 'refractor/lang/javascript';
import json from 'refractor/lang/json';
import jsx from 'refractor/lang/jsx';
import kotlin from 'refractor/lang/kotlin';
import makefile from 'refractor/lang/makefile';
import markdown from 'refractor/lang/markdown';
import markup from 'refractor/lang/markup';
import php from 'refractor/lang/php';
import python from 'refractor/lang/python';
import ruby from 'refractor/lang/ruby';
import rust from 'refractor/lang/rust';
import sql from 'refractor/lang/sql';
import swift from 'refractor/lang/swift';
import toml from 'refractor/lang/toml';
import tsx from 'refractor/lang/tsx';
import typescript from 'refractor/lang/typescript';
import yaml from 'refractor/lang/yaml';

// A fixed set: what is not here is shown without color, and nothing is ever fetched to color it.
for (const language of [markup, css, c, cpp, csharp, javascript, jsx, typescript, tsx, json, bash, docker, go, java, kotlin, makefile, markdown, php, python, ruby, rust, sql, swift, toml, yaml]) refractor.register(language);

const BY_ENDING: Record<string, string> = {
  ts: 'typescript', mts: 'typescript', cts: 'typescript', tsx: 'tsx', js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'jsx',
  json: 'json', css: 'css', html: 'markup', htm: 'markup', xml: 'markup', svg: 'markup', sh: 'bash', bash: 'bash', zsh: 'bash',
  py: 'python', go: 'go', rs: 'rust', java: 'java', kt: 'kotlin', swift: 'swift', rb: 'ruby', php: 'php',
  c: 'c', h: 'c', cc: 'cpp', cpp: 'cpp', hpp: 'cpp', cs: 'csharp', yml: 'yaml', yaml: 'yaml', md: 'markdown', sql: 'sql', toml: 'toml',
};
const BY_NAME: Record<string, string> = { Dockerfile: 'docker', Makefile: 'makefile' };

/** The language a file is written in, going by its name. */
export function languageOf(path: string): string | undefined {
  const name = path.slice(path.lastIndexOf('/') + 1);
  return BY_NAME[name] ?? BY_ENDING[name.slice(name.lastIndexOf('.') + 1).toLowerCase()];
}

export { refractor };
