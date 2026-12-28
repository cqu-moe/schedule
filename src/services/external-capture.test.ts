import { describe, expect, it } from "vitest";
import { EMPTY_ICS } from "./ics";
import { buildExternalCaptureResult, ExternalCaptureError } from "./external-capture";

const payload = {
  contractVersion: 1,
  sourceType: "admin_class",
  target: {
    id: "SYNTH-ADMIN-001",
    name: "Synthetic Admin Class 001",
  },
  session: {
    id: "SYNTH-CURRENT-SESSION",
    name: "Synthetic Current Session",
    beginDate: "2026-09-07",
  },
  timetable: {
    maxSection: 12,
    classTimetableVOList: [
      {
        courseName: "Synthetic Course A",
        instructorName: "Synthetic Instructor A",
        roomName: "SYNTH-ROOM-001",
        position: "Synthetic Position",
        campusName: "Synthetic Campus",
        weekDay: 1,
        teachingWeek: "1101",
        period: "11000000000000",
        exprProjectName: null,
        assignTeachingObject: [{ adminClassId: "SYNTH-ADMIN-001" }],
        secretField: "must-not-leak",
      },
    ],
  },
};


function captureError(
  payload: unknown,
  expected = { sourceType: "admin_class" as const, sourceId: "SYNTH-ADMIN-001" },
): ExternalCaptureError {
  try {
    buildExternalCaptureResult(payload, expected);
  } catch (error) {
    if (error instanceof ExternalCaptureError) return error;
    throw error;
  }
  throw new Error("expected buildExternalCaptureResult to fail");
}

describe("buildExternalCaptureResult", () => {
  const weekly = {
    courseName: "社会实践", courseCode: "000100", instructorName: "教师甲",
    teachingWeek: "0000000001", weekDay: null, period: null,
    notArrangeTimeAndRoom: true, wholeWeekOccupy: false, classNbr: "000100-001",
    assignTeachingObject: [{ adminClassId: payload.target.id }], selectedStuIds: ["SECRET"],
  };
  const captureRows = (rows: unknown[]) => buildExternalCaptureResult(
    { ...payload, timetable: { ...payload.timetable, classTimetableVOList: rows } },
    { sourceType: "admin_class", sourceId: payload.target.id },
  );

  it("retains five week-only classes, without adding calendar occurrences or changing timed UIDs", () => {
    const classes = ["001", "002", "003", "004", "005"].map(n => ({ ...weekly, classNbr: "000100-" + n }));
    const only = captureRows([...classes, classes[0]]);
    expect(only.quality).toBe("complete");
    expect(only.skippedCount).toBe(0);
    expect(only.result.icsContent).toBe(EMPTY_ICS);
    expect(only.courses).toEqual(JSON.parse(only.result.coursesJson!));
    expect(JSON.parse(only.result.coursesJson!)).toEqual(classes.map(row => ({
      kind: "week_only", name: "社会实践", weeks: [10], instructor: "教师甲",
      class_number: row.classNbr, course_code: "000100",
    })));
    const timed = payload.timetable.classTimetableVOList;
    const mixed = captureRows([...timed, ...classes]);
    expect(mixed.quality).toBe("complete");
    expect(mixed.skippedCount).toBe(0);
    expect(mixed.result.icsContent).toBe(captureRows(timed).result.icsContent);
    expect(mixed.result.coursesJson).not.toContain("SECRET");
  });

  it("still counts incomplete or invalid rows and rejects another target even for week-only classes", () => {
    const invalid = [
      { notArrangeTimeAndRoom: undefined }, { notArrangeTimeAndRoom: "true" },
      { notArrangeTimeAndRoom: false, wholeWeekOccupy: true }, { teachingWeek: "000" },
      { teachingWeek: "1x" }, { courseName: " " }, { weekDay: 2 }, { period: "11" },
      { classNbr: "wrong\nvalue" }, { instructorName: 42 },
    ];
    const mixed = captureRows([weekly, ...invalid.map(patch => ({ ...weekly, ...patch }))]);
    expect(mixed.quality).toBe("partial");
    expect(mixed.skippedCount).toBe(invalid.length);
    expect(() => captureRows([{ ...weekly, assignTeachingObject: [{ adminClassId: "other" }] }]))
      .toThrow(ExternalCaptureError);
  });

  it("projects a whitelisted admin-class capture into stable schedule output", () => {
    const captured = buildExternalCaptureResult(payload, {
      sourceType: "admin_class",
      sourceId: "SYNTH-ADMIN-001",
    });

    expect(captured.session).toEqual({
      id: "SYNTH-CURRENT-SESSION",
      name: "Synthetic Current Session",
      beginDate: "2026-09-07",
    });
    expect(captured.sourceName).toBe("Synthetic Admin Class 001");
    expect(captured.quality).toBe("complete");
    expect(captured.skippedCount).toBe(0);
    expect(captured.courses).toEqual([
      {
        name: "Synthetic Course A",
        lecturer: "Synthetic Instructor A",
        room: "SYNTH-ROOM-001",
        position: "Synthetic Position",
        day_of_week: 1,
        start_session: 1,
        end_session: 2,
        weeks: [1, 2, 4],
        experiment_name: undefined,
      },
    ]);
    expect(captured.result.semesterStart).toBe("2026-09-07");
    expect(captured.result.examsJson).toBeNull();
    expect(JSON.parse(captured.result.coursesJson ?? "null")).toEqual(captured.courses);
    expect(captured.result.icsContent).not.toContain("secretField");
    expect(captured.result.icsContent).not.toContain("must-not-leak");
    expect(captured.result.icsContent).toContain("SUMMARY:Synthetic Course A");
    const differentSessionMetadata = structuredClone(payload);
    differentSessionMetadata.session.id = "SYNTH-OTHER-SESSION";
    differentSessionMetadata.session.name = "Synthetic Other Session";
    expect(captured.result.icsContent).toBe(buildExternalCaptureResult(
      differentSessionMetadata,
      { sourceType: "admin_class", sourceId: "SYNTH-ADMIN-001" },
    ).result.icsContent);
  });

  it("keeps valid owned rows when another owned row has unverifiable content", () => {
    const partialPayload = structuredClone(payload);
    const rows = partialPayload.timetable.classTimetableVOList as Array<Record<string, unknown>>;
    rows.push({
      ...rows[0],
      courseName: "Synthetic Course B",
      instructorName: 42,
    });

    const captured = buildExternalCaptureResult(partialPayload, {
      sourceType: "admin_class",
      sourceId: "SYNTH-ADMIN-001",
    });

    expect(captured.quality).toBe("partial");
    expect(captured.skippedCount).toBe(1);
    expect(captured.courses.map((course) => course.name)).toEqual(["Synthetic Course A"]);
  });

  it("rejects malformed wrappers and target ownership without leaking payload content", () => {
    const missingRows = structuredClone(payload);
    delete missingRows.timetable.classTimetableVOList;
    const invalidDate = structuredClone(payload);
    invalidDate.session.beginDate = "2026-02-30";
    const invalidMaxSection = structuredClone(payload);
    invalidMaxSection.timetable.maxSection = 15;
    const wrongSource = structuredClone(payload);
    wrongSource.sourceType = "room";
    const unsafeTargetName = structuredClone(payload);
    unsafeTargetName.target.name = "Synthetic\nAdmin Class";
    const wrongTarget = structuredClone(payload);
    wrongTarget.target.id = "SYNTH-OTHER-ADMIN";
    const wrongOwner = structuredClone(payload);
    const ownedRow = wrongOwner.timetable.classTimetableVOList[0] as Record<string, unknown>;
    ownedRow.adminClassId = "SYNTH-ADMIN-001";
    ownedRow.assignTeachingObject = [{ adminClassId: "SYNTH-OTHER-ADMIN" }];

    const cases: Array<[name: string, value: unknown, code: string]> = [
      ["non-object payload", null, "INVALID_CAPTURE_PAYLOAD"],
      ["wrong contract version", { ...payload, contractVersion: 2 }, "INVALID_CAPTURE_PAYLOAD"],
      ["missing timetable rows", missingRows, "INVALID_CAPTURE_PAYLOAD"],
      ["invalid calendar date", invalidDate, "INVALID_CAPTURE_PAYLOAD"],
      ["max section above the slot bound", invalidMaxSection, "INVALID_CAPTURE_PAYLOAD"],
      ["payload source mismatch", wrongSource, "INVALID_CAPTURE_PAYLOAD"],
      ["unsafe target name", unsafeTargetName, "INVALID_CAPTURE_PAYLOAD"],
      ["wrong selected target", wrongTarget, "TARGET_MISMATCH"],
      ["top-level ownership cannot replace nested ownership", wrongOwner, "TARGET_MISMATCH"],
    ];

    for (const [name, value, code] of cases) {
      const error = captureError(value);
      expect(error, name).toBeInstanceOf(ExternalCaptureError);
      expect(error.code, name).toBe(code);
      expect(error.message, name).not.toContain("SYNTH");
      expect(error.message, name).not.toContain("secretField");
    }

    expect(captureError(payload, { sourceType: "student" as never, sourceId: "SYNTH-ADMIN-001" }).code)
      .toBe("UNSUPPORTED_SOURCE_TYPE");
  });

  it("keeps legal empty distinct from an all-skipped partial capture", () => {
    const emptyPayload = structuredClone(payload);
    emptyPayload.timetable.classTimetableVOList = [];
    const empty = buildExternalCaptureResult(emptyPayload, {
      sourceType: "admin_class",
      sourceId: "SYNTH-ADMIN-001",
    });

    expect(empty.quality).toBe("empty");
    expect(empty.skippedCount).toBe(0);
    expect(empty.courses).toEqual([]);
    expect(empty.result.icsContent).toBe(EMPTY_ICS);

    const allSkippedPayload = structuredClone(payload);
    allSkippedPayload.timetable.classTimetableVOList[0].courseName = "";
    const allSkipped = buildExternalCaptureResult(allSkippedPayload, {
      sourceType: "admin_class",
      sourceId: "SYNTH-ADMIN-001",
    });

    expect(allSkipped.quality).toBe("partial");
    expect(allSkipped.skippedCount).toBe(1);
    expect(allSkipped.courses).toEqual([]);
    expect(allSkipped.result.icsContent).toBe(EMPTY_ICS);
  });

  it("skips owned rows with unverifiable course time or bitmap content", () => {
    const invalidRows: unknown[] = [
      { courseName: "" },
      { weekDay: 0 },
      { teachingWeek: "2" },
      { period: "000" },
      { period: "1".repeat(15) },
      { teachingWeek: "1".repeat(65) },
    ];

    for (const invalidRow of invalidRows) {
      const invalidPayload = structuredClone(payload);
      invalidPayload.timetable.classTimetableVOList[0] = {
        ...invalidPayload.timetable.classTimetableVOList[0],
        ...invalidRow,
      };
      const captured = buildExternalCaptureResult(invalidPayload, {
        sourceType: "admin_class",
        sourceId: "SYNTH-ADMIN-001",
      });

      expect(captured.quality).toBe("partial");
      expect(captured.skippedCount).toBe(1);
      expect(captured.courses).toEqual([]);
    }
  });

  it("skips an owned row whose active period exceeds the captured maxSection", () => {
    const boundedPayload = structuredClone(payload);
    const rows = boundedPayload.timetable.classTimetableVOList;
    rows.push({
      ...structuredClone(rows[0]),
      courseName: "Synthetic Course Beyond Bound",
      period: "0".repeat(13) + "1",
    });

    const captured = buildExternalCaptureResult(boundedPayload, {
      sourceType: "admin_class",
      sourceId: "SYNTH-ADMIN-001",
    });

    expect(captured.quality).toBe("partial");
    expect(captured.skippedCount).toBe(1);
    expect(captured.courses.map((course) => course.name)).toEqual(["Synthetic Course A"]);
  });

  it("splits noncontiguous periods, preserves experiments, and deduplicates exact rows", () => {
    const splitPayload = structuredClone(payload);
    const row = splitPayload.timetable.classTimetableVOList[0];
    row.teachingWeek = "101";
    row.period = "110011";
    row.exprProjectName = "Synthetic Experiment Project";
    splitPayload.timetable.classTimetableVOList.push(structuredClone(row));

    const captured = buildExternalCaptureResult(splitPayload, {
      sourceType: "admin_class",
      sourceId: "SYNTH-ADMIN-001",
    });

    expect(captured.quality).toBe("complete");
    expect(captured.skippedCount).toBe(0);
    expect(captured.courses).toEqual([
      {
        name: "Synthetic Course A",
        lecturer: "Synthetic Instructor A",
        room: "SYNTH-ROOM-001",
        position: "Synthetic Position",
        day_of_week: 1,
        start_session: 1,
        end_session: 2,
        weeks: [1, 3],
        experiment_name: "Synthetic Experiment Project",
      },
      {
        name: "Synthetic Course A",
        lecturer: "Synthetic Instructor A",
        room: "SYNTH-ROOM-001",
        position: "Synthetic Position",
        day_of_week: 1,
        start_session: 5,
        end_session: 6,
        weeks: [1, 3],
        experiment_name: "Synthetic Experiment Project",
      },
    ]);
  });

  it("keeps distinct UID identities for same-name concurrent courses with different content", () => {
    const concurrentPayload = structuredClone(payload);
    const rows = concurrentPayload.timetable.classTimetableVOList;
    rows.push({
      ...structuredClone(rows[0]),
      roomName: "SYNTH-ROOM-002",
      exprProjectName: "Synthetic Experiment Project",
    });
    rows.push({ ...structuredClone(rows[0]), roomName: "SYNTH-ROOM-003" });

    const captured = buildExternalCaptureResult(concurrentPayload, {
      sourceType: "admin_class",
      sourceId: "SYNTH-ADMIN-001",
    });
    const uids = [...captured.result.icsContent.matchAll(/^UID:(.+)$/gm)]
      .map((match) => match[1]);

    expect(captured.courses).toHaveLength(3);
    expect((captured.result.icsContent.match(/BEGIN:VEVENT/g) ?? []).length).toBe(9);
    expect(uids).toHaveLength(9);
    expect(new Set(uids).size).toBe(9);
    rows.reverse();
    const reordered = buildExternalCaptureResult(concurrentPayload, {
      sourceType: "admin_class", sourceId: "SYNTH-ADMIN-001",
    });
    expect([...reordered.result.icsContent.matchAll(/^UID:(.+)$/gm)].map(match => match[1]).sort())
      .toEqual([...uids].sort());
  });

  it("preserves existing occurrence UIDs when weeks and mutable details change", () => {
    const expected = { sourceType: "admin_class" as const, sourceId: "SYNTH-ADMIN-001" };
    const before = buildExternalCaptureResult(payload, expected).result.icsContent;
    const updated = structuredClone(payload);
    Object.assign(updated.timetable.classTimetableVOList[0], {
      teachingWeek: "11011", roomName: "SYNTH-ROOM-UPDATED", instructorName: "Replacement Instructor",
    });
    const after = buildExternalCaptureResult(updated, expected).result.icsContent;
    const events = (ics: string) => new Map([...ics.matchAll(/BEGIN:VEVENT\r\nUID:(.+)\r\nDTSTART:(.+)\r\n/g)]
      .map((match) => [match[2], match[1]]));
    const originalEvents = events(before), refreshedEvents = events(after);
    expect(originalEvents.size).toBe(3);
    expect(refreshedEvents.size).toBe(4);
    for (const [start, uid] of originalEvents) expect(refreshedEvents.get(start)).toBe(uid);
    expect(after).toContain("LOCATION:SYNTH-ROOM-UPDATED");
    expect(after).toContain("教师：Replacement Instructor");
  });

  it("fails closed when the capture carries unsupported nonclass arrays", () => {
    const timetableArrayPayload = structuredClone(payload);
    timetableArrayPayload.timetable.examTimetableVOList = [];
    const topLevelArrayPayload: Record<string, unknown> = {
      ...structuredClone(payload),
      examTimetableVOList: [],
    };

    for (const [name, value] of [
      ["timetable array", timetableArrayPayload],
      ["top-level array", topLevelArrayPayload],
    ] as const) {
      expect(captureError(value).code, name).toBe("INVALID_CAPTURE_PAYLOAD");
    }
  });
  it.each([-1, 1.5, "3", null, 100001])("rejects malformed completeness counts %s", (count) => {
    const invalid = structuredClone(payload);
    (invalid.timetable as Record<string, unknown>).unverifiedItemCount = count;
    expect(captureError(invalid).code).toBe("INVALID_CAPTURE_PAYLOAD");
  });

});
