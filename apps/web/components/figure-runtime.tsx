"use client";

/**
 * The part of the reader that needs the runtime for figures of mcf-npm. It is loaded when a lesson
 * has something for it to show, see figures.tsx.
 */
import "mcf-npm/figures.css";
import type { ReaderFigure, ReaderQuestion, StepCheck } from "@theoria/reader";
import {
  mountFigure,
  mountQuestionInput,
  mountSteps,
  type FigureHandle,
  type FigureSource,
  type InputState,
  type ParameterValues,
  type QuestionInputHandle,
  type QuestionResponse,
  type QuestionSource,
  type StepsSource,
} from "mcf-npm/interactive";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { FigureSettings, RichTools, StepsProps } from "./figures";

/** Always the newest function, without starting an effect again. */
function useLatest<T>(value: T) {
  const latest = useRef(value);
  useEffect(() => {
    latest.current = value;
  });
  return latest;
}

export function MountedFigure({
  figure,
  parameters,
  tools,
  onHandle,
}: {
  readonly figure: ReaderFigure;
  readonly parameters?: ParameterValues | undefined;
  readonly tools: RichTools;
  readonly onHandle?: ((handle: FigureHandle | undefined) => void) | undefined;
}) {
  const box = useRef<HTMLDivElement>(null);
  const handled = useLatest(onHandle);
  const first = useRef(parameters);
  const { figure: source, rows } = figure;
  useEffect(() => {
    // The element is empty, so without a figure the runtime writes the printed form into it.
    const handle = mountFigure(
      box.current!,
      source as unknown as FigureSource,
      {
        ...tools,
        ...(rows ? { datasets: rows } : {}),
        ...(first.current ? { parameters: first.current } : {}),
      },
    );
    handled.current?.(handle);
    return () => {
      handled.current?.(undefined);
      handle.destroy();
    };
  }, [handled, rows, source, tools]);
  return <div ref={box} />;
}

const same = (left: unknown, right: unknown): boolean =>
  JSON.stringify(left ?? null) === JSON.stringify(right ?? null);

/** Longest time that a change of a slider waits before it is stored, in milliseconds. */
const PATIENCE = 150;

export function MountedInput({
  question,
  response,
  labelId,
  figure,
  tools,
  onChange,
}: {
  readonly question: ReaderQuestion;
  readonly response: unknown;
  readonly labelId: string;
  readonly figure: FigureHandle | undefined;
  readonly tools: RichTools;
  readonly onChange: (response: unknown) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<QuestionInputHandle>(undefined);
  /** What this input last said or was told. */
  const known = useRef(response);
  const report = useLatest(onChange);
  const { renderRich } = tools;

  useEffect(() => {
    let waiting: InputState | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const send = () => {
      clearTimeout(timer);
      timer = undefined;
      if (!waiting) return;
      const { response: value } = waiting;
      waiting = undefined;
      known.current = value;
      report.current(value);
    };
    const handle = mountQuestionInput(
      box.current!,
      question as unknown as QuestionSource,
      {
        renderRich,
        labelledBy: labelId,
        response: (known.current ?? null) as QuestionResponse,
        figure: figure ?? null,
        onChange: (state) => {
          waiting = state;
          // A slider reports every pixel, and each answer is stored.
          timer ??= setTimeout(send, PATIENCE);
        },
      },
    );
    input.current = handle;
    // Whatever is pressed next, "Check answer" for one, has to find the newest answer.
    addEventListener("pointerdown", send, true);
    addEventListener("keydown", send, true);
    return () => {
      send();
      removeEventListener("pointerdown", send, true);
      removeEventListener("keydown", send, true);
      input.current = undefined;
      handle.destroy();
    };
  }, [figure, labelId, question, renderRich, report]);

  // An answer that came from elsewhere: another tab, another device, or starting over.
  useEffect(() => {
    if (same(response, known.current)) return;
    known.current = response;
    input.current?.setResponse((response ?? null) as QuestionResponse);
  }, [response]);
  return <div ref={box} />;
}

export function MountedSteps({
  steps,
  tools,
  onShowFigure,
  renderCheck,
}: StepsProps & {
  readonly tools: RichTools;
  readonly onShowFigure: (figure: string, settings: FigureSettings) => void;
  readonly renderCheck: (check: StepCheck) => ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const show = useLatest(onShowFigure);
  const [checks, setChecks] = useState<
    readonly { readonly target: HTMLElement; readonly check: StepCheck }[]
  >([]);
  const { renderRich } = tools;
  useEffect(() => {
    const found: { target: HTMLElement; check: StepCheck }[] = [];
    const handle = mountSteps(box.current!, steps as unknown as StepsSource, {
      renderRich,
      renderCheck: (target, question) => {
        found.push({ target, check: question as unknown as StepCheck });
      },
      showFigure: (figure, values) => show.current(figure, values),
    });
    setChecks(found);
    return () => handle.destroy();
  }, [renderRich, show, steps]);
  return (
    <>
      <div ref={box} />
      {checks.map(({ target, check }) =>
        createPortal(renderCheck(check), target, check.id),
      )}
    </>
  );
}
