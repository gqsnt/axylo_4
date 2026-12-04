import { writeFile } from "node:fs/promises";

export async function generateReport(runJson, paths) {
  const summary = `${runJson.cases.length} physical cases across ${runJson.selection.profiles.length} profiles. ${runJson.gallery.length} gallery captures.`;
  await Promise.all([
    writeFile(
      paths.html,
      '<!doctype html><meta charset="utf-8"><title>Bench v3</title><h1>Bench v3</h1><p>' +
        summary +
        "</p>",
      { flag: "wx" },
    ),
    writeFile(paths.md, "# Bench v3\n\n" + summary + "\n", { flag: "wx" }),
  ]);
}
