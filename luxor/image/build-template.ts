// Builds the Luxor image Moka's sandboxes run in (Node 22, Playwright,
// Chromium). Luxor builds from a TemplateSpec with a Git context, not a
// Dockerfile. Usage: npm run luxor:image  -> prints LUXOR_IMAGE to set.
//
// Needs LUXOR_AUTH_TOKEN and REPO_URL (a public Git URL of this repo).

import { LuxorSandbox, TemplateSpec } from "@luxorai/sandbox";

async function main() {
  const repo = process.env.REPO_URL;
  if (!process.env.LUXOR_AUTH_TOKEN && !process.env.LUXOR_API_KEY) throw new Error("Set LUXOR_AUTH_TOKEN");
  if (!repo) throw new Error("Set REPO_URL to the public Git URL of this repo");
  const ref = process.env.REPO_REF ?? "main";

  const spec = new TemplateSpec()
    .withGitContext({ repo, ref })
    .workdir("/home/tenki")
    .copy("luxor/image/setup.sh", "/home/tenki/setup.sh")
    .run("sh /home/tenki/setup.sh");

  const violations = spec.validate();
  if (violations.length) throw new Error(`template spec invalid: ${JSON.stringify(violations)}`);

  const client = new LuxorSandbox();
  const template = await client.createTemplate({ name: "moka-playwright", spec });
  console.log(`template ${template.id ?? template.name}: building from ${repo}@${ref}...`);
  const build = await client.buildTemplate(template, { waitForCompletion: true });
  const image = build.image?.digestRef ?? build.imageDigestRef;
  if (!image) throw new Error(`build finished without an image: ${JSON.stringify(build)}`);
  console.log(`\nBuilt. Set this in .env.local and Vercel:\nLUXOR_IMAGE=${image}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
