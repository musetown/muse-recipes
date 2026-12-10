import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  renderPrompt,
  renderRecipe,
  renderTemplateSkill,
  TEMPLATE_SKILL_START,
  TEMPLATE_SKILL_END,
} from '../src/generate';
import { validateBundle } from '../src/validate';
import { baseManifest, cleanup, makeBundle } from './fixture';

afterAll(cleanup);

describe('required per-template Skill', () => {
  it('derives the complete playbook from the same manifest as the prompt and recipe', () => {
    const manifest = baseManifest();
    const skill = renderTemplateSkill(manifest);
    for (const heading of [
      'Install',
      'Customize: owner questions and slot defaults',
      'Build in this order',
      'Verify against the checklist and screenshots',
      'Use and operate the Space',
      'Update and merge while preserving owner data',
      'Troubleshoot common failures',
      'What not to change',
    ]) {
      expect(skill).toContain(`### ${heading}`);
    }
    for (const slot of manifest.slots) {
      expect(skill).toContain(slot.prompt_question);
      expect(skill).toContain(slot.placeholder);
    }
    expect(skill).toContain('| USD |');
    expect(skill).toContain('None; leave visibly empty.');
    expect(skill).toContain('one of USD / EUR / GBP');
    expect(skill).toContain('Should weeks start on Monday or Sunday?');
    for (const check of manifest.spec.checklist) expect(skill).toContain(check.check);
    for (const screenshot of manifest.assets.screenshots) {
      expect(skill).toContain(screenshot.path);
      expect(skill).toContain(screenshot.caption);
      expect(skill).toContain(`views: ${screenshot.views.join(', ')}`);
    }
    for (const step of manifest.spec.playbook.build) expect(skill).toContain(step);
    expect(skill).toContain(manifest.spec.playbook.troubleshooting[0]!.action);
    const prompt = renderPrompt(manifest);
    expect(prompt).toContain(skill.trimEnd());
    expect(renderRecipe(manifest, prompt)).toContain(skill.trimEnd());
    expect(renderTemplateSkill(manifest)).toBe(skill);
  });

  it('keeps the prompt and playbook consistent about defaults and zero-answer installs', () => {
    const manifest = baseManifest();
    const prompt = renderPrompt(manifest);
    const recipe = renderRecipe(manifest, prompt);
    for (const document of [prompt, recipe, renderTemplateSkill(manifest)]) {
      expect(document).toContain('ask at most five unanswered questions');
      expect(document).toContain('Use declared defaults without asking');
      expect(document).toContain('build immediately without a second confirmation');
      expect(document).toContain('Never invent an answer to an open choice');
      expect(document).not.toContain('wait for my OK');
      expect(document).not.toContain('asks you about each one');
      expect(document).not.toContain('Ask for everything');
    }
  });

  it('rejects a manifest without a per-template playbook', () => {
    const dir = makeBundle({
      manifest: (manifest) => {
        Reflect.deleteProperty(manifest.spec, 'playbook');
      },
    });
    const report = validateBundle(dir);
    expect(report.status).toBe('fail');
    expect(
      report.findings.some(
        (finding) => finding.rule === 'SCHEMA' && finding.message.includes('playbook'),
      ),
    ).toBe(true);
  });

  it.each(['install', 'build', 'operate', 'update', 'do_not_change', 'troubleshooting'] as const)(
    'rejects an empty %s section',
    (field) => {
      const dir = makeBundle({
        manifest: (manifest) => {
          manifest.spec.playbook[field] = [];
        },
      });
      expect(validateBundle(dir).findings.some((finding) => finding.rule === 'SCHEMA')).toBe(true);
    },
  );

  it('rejects whitespace-only instructions and incomplete troubleshooting', () => {
    const blank = makeBundle({
      manifest: (manifest) => {
        manifest.spec.playbook.build = ['     '];
      },
    });
    expect(validateBundle(blank).status).toBe('fail');
    const incomplete = makeBundle({
      manifest: (manifest) => {
        Reflect.deleteProperty(manifest.spec.playbook.troubleshooting[0]!, 'action');
      },
    });
    expect(validateBundle(incomplete).status).toBe('fail');
  });

  it.each(['template.md', 'prompt.txt'])(
    'rejects removed or changed Skill content in %s',
    (name) => {
      for (const replacement of [
        '',
        `${TEMPLATE_SKILL_START}\n## Template Skill\nUnverified instructions.\n${TEMPLATE_SKILL_END}`,
      ]) {
        const dir = makeBundle({
          after: (bundle) => {
            const file = join(bundle, name);
            const original = readFileSync(file, 'utf8');
            const start = original.indexOf(TEMPLATE_SKILL_START);
            const end = original.indexOf(TEMPLATE_SKILL_END, start) + TEMPLATE_SKILL_END.length;
            writeFileSync(file, original.slice(0, start) + replacement + original.slice(end));
          },
        });
        expect(validateBundle(dir).findings.some((finding) => finding.rule === 'GENERATION')).toBe(
          true,
        );
      }
    },
  );
});
