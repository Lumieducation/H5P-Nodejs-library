/**
 * Checks that the instructions and skills for coding agents work with any
 * agent, not only with the one their author uses:
 *
 * - CLAUDE.md imports AGENTS.md.
 * - Every directory in .agents/skills has a SKILL.md with a valid name and
 *   description, is listed in AGENTS.md and has a symlink in .claude/skills.
 * - .claude/skills contains nothing else, and there is no .claude/commands.
 * - Skills don't use tool names, placeholders or paths of a single product.
 *
 * Usage: ts-node scripts/check-agent-files.ts [root directory]
 * Exits with code 1 if there are errors.
 */

/// <reference types="node" />

import * as path from 'path';
import {
    existsSync,
    lstatSync,
    readFileSync,
    readdirSync,
    readlinkSync
} from 'fs';

const root = path.resolve(process.argv[2] ?? '.');
const skillsDirectory = path.join(root, '.agents/skills');
const linksDirectory = path.join(root, '.claude/skills');

/** Terms that only one product understands, and what to write instead. */
const productTerms: [RegExp, string][] = [
    [/\$ARGUMENTS|\$\d\b/, 'refer to what the user named'],
    [/general-purpose|subagent_type/, 'write "subagent"'],
    [
        /\b(SendMessage|WebSearch|WebFetch|AskUserQuestion|TodoWrite)\b/,
        'describe the action instead of naming the tool'
    ],
    [/scratchpad/i, 'write "temporary directory outside the repository"'],
    [/\.claude\/|CLAUDE\.md/, 'refer to .agents/ or AGENTS.md']
];

const errors: string[] = [];

const listDirectory = (directory: string): string[] =>
    existsSync(directory) ? readdirSync(directory) : [];

/**
 * Reads a single-line frontmatter value. Plain values that YAML parsers would
 * misread are reported, because some agents silently skip such skills.
 */
const readField = (
    frontmatter: string,
    field: string,
    file: string
): string | undefined => {
    const value = new RegExp(`^${field}:[ \\t]*(.*)$`, 'm')
        .exec(frontmatter)?.[1]
        .trim();
    if (!value) {
        errors.push(`${file}: "${field}" is missing in the frontmatter`);
        return undefined;
    }
    const quoted = /^'((?:[^']|'')*)'$|^"((?:[^"\\]|\\.)*)"$/.exec(value);
    if (quoted) {
        return quoted[1] ?? quoted[2];
    }
    if (/^[[\]{}&*!|>'"%@`#,]|^[-?:] |: |:$| #/.test(value)) {
        errors.push(`${file}: "${field}" must be quoted to be valid YAML`);
    }
    return value;
};

const agentsMd = readFileSync(path.join(root, 'AGENTS.md'), 'utf-8');
if (
    !/^@AGENTS\.md$/m.test(readFileSync(path.join(root, 'CLAUDE.md'), 'utf-8'))
) {
    errors.push('CLAUDE.md: must import AGENTS.md with a line "@AGENTS.md"');
}
if (existsSync(path.join(root, '.claude/commands'))) {
    errors.push('.claude/commands: move the commands to .agents/skills');
}

const skills = listDirectory(skillsDirectory).filter((name) =>
    lstatSync(path.join(skillsDirectory, name)).isDirectory()
);
if (skills.length === 0) {
    errors.push('.agents/skills: no skills found');
}

for (const skill of skills) {
    const directory = path.join(skillsDirectory, skill);
    const file = `.agents/skills/${skill}/SKILL.md`;

    if (!existsSync(path.join(directory, 'SKILL.md'))) {
        errors.push(`${file}: file is missing`);
    } else {
        const frontmatter = /^---\n([\s\S]*?)\n---\n/.exec(
            readFileSync(path.join(root, file), 'utf-8')
        )?.[1];
        if (frontmatter === undefined) {
            errors.push(`${file}: frontmatter is missing`);
        } else {
            const name = readField(frontmatter, 'name', file);
            if (name !== undefined && name !== skill) {
                errors.push(`${file}: "name" must be "${skill}"`);
            }
            const description = readField(frontmatter, 'description', file);
            if (description !== undefined && description.length > 1024) {
                errors.push(
                    `${file}: "description" is longer than 1024 characters`
                );
            }
        }
    }
    if (skill.length > 64 || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(skill)) {
        errors.push(
            `.agents/skills/${skill}: use up to 64 lowercase letters, digits and single hyphens`
        );
    }
    if (!agentsMd.includes(`- \`${skill}\`:`)) {
        errors.push(`AGENTS.md: skill "${skill}" isn't listed`);
    }

    const link = path.join(linksDirectory, skill);
    const target = `../../.agents/skills/${skill}`;
    if (
        !listDirectory(linksDirectory).includes(skill) ||
        !lstatSync(link).isSymbolicLink() ||
        readlinkSync(link) !== target
    ) {
        errors.push(`.claude/skills/${skill}: must be a symlink to ${target}`);
    }

    for (const entry of readdirSync(directory, {
        recursive: true
    }) as string[]) {
        if (!entry.endsWith('.md')) {
            continue;
        }
        readFileSync(path.join(directory, entry), 'utf-8')
            .split('\n')
            .forEach((line, index) => {
                for (const [term, advice] of productTerms) {
                    const match = term.exec(line);
                    if (match) {
                        errors.push(
                            `.agents/skills/${skill}/${entry}:${index + 1}: "${match[0]}" is specific to one agent; ${advice}`
                        );
                    }
                }
            });
    }
}

for (const name of listDirectory(linksDirectory)) {
    if (!skills.includes(name)) {
        errors.push(
            `.claude/skills/${name}: has no counterpart in .agents/skills`
        );
    }
}

if (errors.length > 0) {
    console.error(errors.join('\n'));
    process.exit(1);
}
console.log(`Agent files are fine (${skills.length} skills).`);
