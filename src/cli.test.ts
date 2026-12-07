import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { runCli } from "./cli";

const fixturePath = fileURLToPath(
  new URL("../examples/man-eus.fixture.json", import.meta.url),
);
const repoRoot = fileURLToPath(new URL("..", import.meta.url));

function capture() {
  const stdout: string[] = [];
  const stderr: string[] = [];
  return {
    stdout,
    stderr,
    io: {
      stdout: (text: string) => stdout.push(text),
      stderr: (text: string) => stderr.push(text),
      env: {},
    },
  };
}

describe("rail-delay CLI", () => {
  it("checks a fixture without credentials", async () => {
    const { stdout, stderr, io } = capture();
    const code = await runCli(
      [
        "check",
        "--from",
        "MAN",
        "--to",
        "EUS",
        "--date",
        "2026-11-14",
        "--ticket",
        "42.50",
        "--fixture",
        fixturePath,
      ],
      io,
    );

    expect(code).toBe(0);
    expect(stderr).toEqual([]);
    const report = JSON.parse(stdout.join("\n"));
    expect(report.source).toBe("fixture");
    expect(report.delayMinutes).toBe(35);
    expect(report.eligibility.eligible).toBe(true);
    expect(report.eligibility.compensationPence).toBe(4250);
  });

  it("resolves a relative fixture path from the working directory", async () => {
    const { stdout, io } = capture();
    const code = await runCli(
      [
        "check",
        "--from",
        "MAN",
        "--to",
        "EUS",
        "--date",
        "2026-11-14",
        "--ticket",
        "42.50",
        "--fixture",
        "examples/man-eus.fixture.json",
      ],
      { ...io, cwd: repoRoot },
    );

    expect(code).toBe(0);
    expect(JSON.parse(stdout.join("\n")).delayMinutes).toBe(35);
  });

  it("explains which credentials a live check needs", async () => {    const { stderr, io } = capture();
    const code = await runCli(
      ["check", "--from", "MAN", "--to", "EUS", "--date", "2026-11-14"],
      io,
    );

    expect(code).toBe(2);
    expect(stderr.join("\n")).toContain("RDM_HSP_API_KEY");
    expect(stderr.join("\n")).toContain("NRDP_USERNAME");
    expect(stderr.join("\n")).toContain("NRDP_PASSWORD");
  });

  it("rejects unknown commands", async () => {
    const { stderr, io } = capture();
    const code = await runCli(["submit"], io);
    expect(code).toBe(2);
    expect(stderr.join("\n")).toContain('Unknown command "submit"');
  });
});
