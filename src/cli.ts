#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { evaluateEligibility, type JourneyLegInput } from "./eligibility";
import {
  buildCheckFromFixture,
  type CheckReport,
  type RecordedServiceFixture,
} from "./fixture";
import {
  checkJourneyDelay,
  createHspClientFromEnv,
  extractArrivalFromServiceDetails,
} from "./hsp";
import { createLdbwsClientFromEnv } from "./ldbws";
import { getToc } from "./toc-registry";
import { formatHspTime, normalizeHspTime } from "./time";

const USAGE = `Usage:
  rail-delay check --from MAN --to EUS --date 2026-11-14 --ticket 42.50 --fixture <file>
  rail-delay check --from MAN --to EUS --date <today> --departure 10:15 --arrival 12:45 --ticket 42.50

Options:
  --from <CRS>        Origin station code
  --to <CRS>          Destination station code
  --date <YYYY-MM-DD> Travel date
  --ticket <GBP>      Fare paid, in pounds (for example 42.50)
  --fixture <file>    Read a recorded HSP service response instead of calling the API
  --departure <HH:MM> Scheduled departure (required for live checks unless looked up)
  --arrival <HH:MM>   Scheduled arrival (required for live checks unless looked up)
  --help              Show this help

Live checks require RDM_HSP_API_KEY, or NRDP_USERNAME and NRDP_PASSWORD.
Looking up a departure automatically also requires LDBWS_API_KEY.

This command reports delay and estimated eligibility. It does not submit a claim.`;

class CliError extends Error {
  constructor(
    message: string,
    readonly exitCode = 2,
  ) {
    super(message);
    this.name = "CliError";
  }
}

interface CliIO {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  env: NodeJS.ProcessEnv;
  cwd: string;
}

interface ParsedFlags {
  values: Map<string, string>;
  help: boolean;
}

const FLAGS_WITH_VALUES = new Set([
  "from",
  "to",
  "date",
  "ticket",
  "ticket-pence",
  "fixture",
  "departure",
  "arrival",
]);

function parseArgs(argv: string[]): { command?: string; flags: ParsedFlags } {
  const values = new Map<string, string>();
  let help = false;
  let command: string | undefined;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    if (arg === "--help" || arg === "-h") {
      help = true;
      continue;
    }
    if (!arg.startsWith("--")) {
      if (!command) {
        command = arg;
        continue;
      }
      throw new CliError(`Unexpected argument "${arg}"`);
    }

    const equals = arg.indexOf("=");
    const name = (equals >= 0 ? arg.slice(2, equals) : arg.slice(2)).trim();
    if (!FLAGS_WITH_VALUES.has(name)) {
      throw new CliError(`Unknown option "--${name}"`);
    }

    const value = equals >= 0 ? arg.slice(equals + 1) : argv[++index];
    if (value == null || value.startsWith("--")) {
      throw new CliError(`Option "--${name}" needs a value`);
    }
    values.set(name, value);
  }

  return { command, flags: { values, help } };
}

function required(flags: ParsedFlags, name: string): string {
  const value = flags.values.get(name)?.trim();
  if (!value) throw new CliError(`Option "--${name}" is required`);
  return value;
}

function parseFarePence(flags: ParsedFlags): number | undefined {
  if (flags.values.has("ticket-pence")) {
    const raw = required(flags, "ticket-pence");
    if (!/^\d+$/.test(raw)) throw new CliError("--ticket-pence must be a whole number of pence");
    return Number(raw);
  }

  const raw = flags.values.get("ticket");
  if (!raw) return undefined;
  if (!/^\d+(\.\d{1,2})?$/.test(raw)) {
    throw new CliError("--ticket must be a positive amount such as 42.50");
  }
  return Math.round(Number(raw) * 100);
}

function normalizeCrs(value: string, field: string): string {
  const crs = value.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(crs)) {
    throw new CliError(`${field} must be a three-letter CRS code, got "${value}"`);
  }
  return crs;
}

function normalizeTime(value: string, field: string): string {
  if (!/^\d{1,2}:\d{2}$/.test(value.trim())) {
    throw new CliError(`${field} must be HH:MM, got "${value}"`);
  }
  return value.trim();
}

function addEligibility(
  report: CheckReport,
  scheduledArrival: string,
  farePaidPence: number | undefined,
): void {
  if (!report.toc || farePaidPence == null) return;
  const leg: JourneyLegInput = {
    travelDate: report.travelDate,
    scheduledDeparture: report.scheduledDeparture,
    scheduledArrival,
    originCrs: report.from,
    destinationCrs: report.to,
    tocCode: report.toc.code,
    farePaidPence,
  };
  report.farePaidPence = farePaidPence;
  report.eligibility = evaluateEligibility(leg, report.delayMinutes, report.cancelled);
}

async function runFixtureCheck(
  flags: ParsedFlags,
  fixturePath: string,
  cwd: string,
): Promise<CheckReport> {
  const resolvedPath = path.resolve(cwd, fixturePath);
  const raw = await readFile(resolvedPath, "utf8");
  let fixture: RecordedServiceFixture;
  try {
    fixture = JSON.parse(raw) as RecordedServiceFixture;
  } catch (error) {
    throw new CliError(
      `could not parse fixture "${fixturePath}": ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  return buildCheckFromFixture(fixture, {
    originCrs: required(flags, "from"),
    destinationCrs: required(flags, "to"),
    travelDate: required(flags, "date"),
    scheduledDeparture: flags.values.get("departure"),
    scheduledArrival: flags.values.get("arrival"),
    farePaidPence: parseFarePence(flags),
  });
}

async function discoverTodayService(
  flags: ParsedFlags,
  env: NodeJS.ProcessEnv,
  from: string,
  to: string,
): Promise<{ departure: string; arrival: string }> {
  const today = new Date().toISOString().slice(0, 10);
  const travelDate = required(flags, "date");
  if (travelDate !== today) {
    throw new CliError(
      "Automatic departure lookup uses today's live board. " +
        `Pass --departure and --arrival for ${travelDate}.`,
    );
  }

  const ldbws = createLdbwsClientFromEnv(env);
  if (!ldbws) {
    throw new CliError(
      "LDBWS_API_KEY is required to look up a departure automatically. " +
        "Pass --departure and --arrival, or set LDBWS_API_KEY.",
    );
  }

  const candidates = await ldbws.findDirectServices({
    crs: from,
    filterCrs: to,
    filterType: "to",
    numRows: 20,
    timeWindow: 120,
  });
  const candidate = candidates.find((service) => service.scheduledArrival) ?? candidates[0];
  if (!candidate?.scheduledArrival) {
    throw new CliError(`No direct service with an arrival time found from ${from} to ${to} today`);
  }
  return {
    departure: candidate.scheduledDeparture,
    arrival: candidate.scheduledArrival,
  };
}

async function runLiveCheck(
  flags: ParsedFlags,
  env: NodeJS.ProcessEnv,
): Promise<CheckReport> {
  const from = normalizeCrs(required(flags, "from"), "--from");
  const to = normalizeCrs(required(flags, "to"), "--to");
  const travelDate = required(flags, "date");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(travelDate)) {
    throw new CliError("--date must be YYYY-MM-DD");
  }

  const hsp = createHspClientFromEnv(env);
  if (!hsp) {
    throw new CliError(
      "HSP credentials are required for a live check. Set RDM_HSP_API_KEY, " +
        "or NRDP_USERNAME and NRDP_PASSWORD.",
    );
  }

  const departureFlag = flags.values.get("departure");
  const arrivalFlag = flags.values.get("arrival");
  let scheduledDeparture = departureFlag
    ? normalizeTime(departureFlag, "--departure")
    : undefined;
  let scheduledArrival = arrivalFlag ? normalizeTime(arrivalFlag, "--arrival") : undefined;

  if (!scheduledDeparture || !scheduledArrival) {
    const discovered = await discoverTodayService(flags, env, from, to);
    scheduledDeparture ??= discovered.departure;
    scheduledArrival ??= discovered.arrival;
  }

  const result = await checkJourneyDelay(hsp, {
    originCrs: from,
    destinationCrs: to,
    travelDate,
    scheduledDeparture,
    scheduledArrival,
  });

  const operatorCode = result.detailsResponse?.serviceAttributesDetails?.toc_code?.toUpperCase();
  const toc = operatorCode ? getToc(operatorCode) : undefined;
  const arrival = result.detailsResponse
    ? extractArrivalFromServiceDetails(result.detailsResponse, to)
    : undefined;
  const scheduledArrivalResolved =
    formatHspTime(result.scheduledArrival) ?? scheduledArrival;
  const warnings: string[] = [];

  if (result.lookupMethod === "failed") {
    warnings.push(
      "HSP could not match the booked service. Check the date, stations and scheduled times.",
    );
  }
  if (operatorCode && !toc) {
    warnings.push(`Unknown operator code "${operatorCode}"; eligibility was not calculated.`);
  }

  const report: CheckReport = {
    source: "live",
    from,
    to,
    travelDate,
    scheduledDeparture,
    scheduledArrival: scheduledArrivalResolved,
    actualArrival: formatHspTime(result.actualArrival),
    delayMinutes: result.delayMinutes,
    cancelled: result.cancelled,
    rid: result.rid,
    operatorCode,
    toc,
    warnings,
  };

  addEligibility(report, normalizeHspTime(scheduledArrivalResolved)!, parseFarePence(flags));
  if (result.lookupMethod) report.warnings.push(`HSP lookup method: ${result.lookupMethod}.`);
  if (arrival?.arrivalInferred) {
    report.warnings.push("Arrival was inferred from neighbouring calling points.");
  }
  return report;
}

export async function runCli(
  argv: string[],
  overrides: Partial<CliIO> = {},
): Promise<number> {
  const io: CliIO = {
    stdout: overrides.stdout ?? ((text) => process.stdout.write(`${text}\n`)),
    stderr: overrides.stderr ?? ((text) => process.stderr.write(`${text}\n`)),
    env: overrides.env ?? process.env,
    cwd: overrides.cwd ?? process.cwd(),
  };

  try {
    const { command, flags } = parseArgs(argv);
    if (flags.help || command === "help" || command == null) {
      io.stdout(USAGE);
      return 0;
    }
    if (command !== "check") {
      throw new CliError(`Unknown command "${command}". Run "rail-delay --help".`);
    }

    const fixturePath = flags.values.get("fixture");
    const report = fixturePath
      ? await runFixtureCheck(flags, fixturePath, io.cwd)
      : await runLiveCheck(flags, io.env);

    io.stdout(JSON.stringify(report, null, 2));
    return 0;
  } catch (error) {
    if (error instanceof CliError) {
      io.stderr(`rail-delay: ${error.message}`);
      return error.exitCode;
    }
    io.stderr(`rail-delay: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
}

const invokedPath = process.argv[1];
if (invokedPath && import.meta.url === pathToFileURL(invokedPath).href) {
  runCli(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
