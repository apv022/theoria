"use client";

import {
  applyRichStyles,
  lessonFigures,
  renderRichContent,
  type AssetResolver,
  type ReaderActivity,
  type ReaderFigure,
  type ReaderLesson,
  type ReaderQuestion,
  type ReaderStructure,
  type ReaderSteps,
  type StepCheck,
} from "@theoria/reader";
import type { FigureHandle } from "mcf-npm/interactive";
import {
  Component,
  createContext,
  lazy,
  Suspense,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import { LessonLinkContext, RichContent } from "./rich-content";

export type FigureSettings = Readonly<Record<string, number | boolean>>;

/** Loads the runtime ahead of the first figure, and so also keeps it for reading without a network. */
export const loadFigures = () => import("./figure-runtime");

const MountedFigure = lazy(async () => ({
  default: (await loadFigures()).MountedFigure,
}));
const MountedInput = lazy(async () => ({
  default: (await loadFigures()).MountedInput,
}));
const MountedSteps = lazy(async () => ({
  default: (await loadFigures()).MountedSteps,
}));

/** What the runtime needs from the reader: course text as safe HTML, and addresses of pictures. */
export interface RichTools {
  readonly renderRich: (
    target: HTMLElement,
    source: string,
    inline: boolean,
  ) => void;
  readonly resolveAsset: (reference: string) => string | undefined;
}

interface Place {
  readonly lesson: ReaderLesson;
  readonly course: ReaderStructure;
  readonly resolveAsset: AssetResolver;
}

function useTools({ lesson, course, resolveAsset }: Place): RichTools {
  return useMemo(
    () => ({
      renderRich: (target, source, inline) => {
        target.innerHTML = renderRichContent(
          source,
          lesson,
          course,
          resolveAsset,
        ).html;
        const only = target.firstElementChild;
        if (inline && target.childNodes.length === 1 && only?.tagName === "P")
          only.replaceWith(...only.childNodes);
        else if (!inline) target.classList.add("reader-rich");
        applyRichStyles(target);
      },
      resolveAsset: (reference) =>
        resolveAsset(assetPath(course, reference) ?? ""),
    }),
    [course, lesson, resolveAsset],
  );
}

/** The path in the package of a picture, named by its path or as `asset:ID`. */
const assetPath = (
  course: ReaderStructure,
  reference: string,
): string | undefined =>
  reference.startsWith("asset:")
    ? course.assets?.find((asset) => asset.id === reference.slice(6))?.source
    : reference;

/** Course text can link to a lesson, also inside a figure. */
function useLessonLinks() {
  const open = useContext(LessonLinkContext);
  return (event: MouseEvent) => {
    const target = (event.target as Element).closest?.("[data-mcf-lesson]");
    if (!target || event.defaultPrevented) return;
    event.preventDefault();
    open(target.getAttribute("data-mcf-lesson")!);
  };
}

/** Shows something else when its content can't be shown, for one when the runtime can't be loaded. */
class Fallback extends Component<
  { readonly to: ReactNode; readonly children: ReactNode },
  { readonly failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? this.props.to : this.props.children;
  }
}

const Loading = ({
  children,
  otherwise,
}: {
  readonly children: ReactNode;
  readonly otherwise: ReactNode;
}) => (
  <Fallback
    to={
      <>
        {otherwise}
        <p className="offline-limit" role="note">
          The interactive part could not be loaded. Reload the page when you are
          online.
        </p>
      </>
    }
  >
    <Suspense fallback={otherwise}>{children}</Suspense>
  </Fallback>
);

interface LessonFigureBoard {
  /** The handle of a figure on the page, once it can be used. */
  readonly handles: Readonly<Record<string, FigureHandle>>;
  readonly put: (id: string, handle: FigureHandle | undefined) => void;
  readonly show: (id: string, settings: FigureSettings) => void;
}
const Board = createContext<LessonFigureBoard>({
  handles: {},
  put: () => undefined,
  show: () => undefined,
});

const figureAnchor = (lesson: ReaderLesson, id: string) =>
  `figure-${lesson.id}:${id}`;

/** Holds the figures of the lesson on the page, so that steps and questions can use them. */
export function LessonFigures({
  lesson,
  children,
}: {
  readonly lesson: ReaderLesson;
  readonly children: ReactNode;
}) {
  const [handles, setHandles] = useState<Record<string, FigureHandle>>({});
  const current = useRef(handles);
  const waiting = useRef<Record<string, FigureSettings>>({});
  const board = useMemo<LessonFigureBoard>(
    () => ({
      handles,
      put: (id, handle) => {
        const next = { ...current.current };
        if (handle) next[id] = handle;
        else delete next[id];
        current.current = next;
        setHandles(current.current);
        const settings = waiting.current[id];
        delete waiting.current[id];
        if (handle && settings) handle.setParameters(settings);
      },
      show: (id, settings) => {
        const handle = current.current[id];
        if (handle) handle.setParameters(settings);
        else waiting.current[id] = settings;
        const place = document.getElementById(figureAnchor(lesson, id));
        place?.scrollIntoView({ block: "center" });
        place?.focus({ preventScroll: true });
      },
    }),
    [handles, lesson],
  );
  return <Board.Provider value={board}>{children}</Board.Provider>;
}

/** A figure as a page without the runtime shows it. */
function StaticFigure({
  figure: { figure },
  ...place
}: Place & { readonly figure: ReaderFigure }) {
  const { course, resolveAsset } = place;
  const { image, table, text } = figure.fallback ?? {};
  const path = image && assetPath(course, image);
  const url = path && resolveAsset(path);
  return (
    <div className="static-figure">
      {figure.title ? (
        <div className="static-figure-title">
          <RichContent source={figure.title} {...place} />
        </div>
      ) : null}
      {/* A picture of the package, which next/image can't resize. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {url ? <img src={url} alt={figure.description} /> : null}
      <p>{figure.description}</p>
      {table ? (
        <div className="table-scroll" tabIndex={0} role="group">
          <table>
            <thead>
              <tr>
                {table.columns.map((column, index) => (
                  <th key={index}>
                    <RichContent source={column} {...place} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows.map((row, index) => (
                <tr key={index}>
                  {row.map((cell, column) => (
                    <td key={column}>
                      {typeof cell === "number" ? (
                        cell
                      ) : (
                        <RichContent source={cell} {...place} />
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {text ? <RichContent source={text} {...place} /> : null}
      {figure.caption ? (
        <RichContent source={figure.caption} {...place} />
      ) : null}
    </div>
  );
}

/** A figure where the author put it. */
export function FigureView({
  figure,
  ...place
}: Place & { readonly figure: ReaderFigure }) {
  const tools = useTools(place);
  const { put } = useContext(Board);
  const follow = useLessonLinks();
  const { id } = figure.figure;
  const keep = useCallback(
    (handle: FigureHandle | undefined) => put(id, handle),
    [id, put],
  );
  return (
    <div
      className="reader-figure"
      id={figureAnchor(place.lesson, id)}
      tabIndex={-1}
      onClick={follow}
      onKeyDown={(event) => {
        if (event.key === "Escape")
          event.currentTarget.classList.remove("wide-figure");
      }}
    >
      <button
        className="expand-figure"
        type="button"
        onClick={(event) => {
          const box = event.currentTarget.parentElement;
          if (!box) return;
          if (box.classList.contains("wide-figure"))
            box.classList.remove("wide-figure");
          else if (document.fullscreenElement === box)
            void document.exitFullscreen();
          else if (box.requestFullscreen)
            void box
              .requestFullscreen()
              .catch(() => box.classList.toggle("wide-figure"));
          else box.classList.toggle("wide-figure");
        }}
      >
        Toggle full view
      </button>
      <Loading otherwise={<StaticFigure figure={figure} {...place} />}>
        <MountedFigure figure={figure} tools={tools} onHandle={keep} />
      </Loading>
    </div>
  );
}

export interface StepsProps {
  readonly steps: ReaderSteps;
}

function StaticSteps({ steps, ...place }: Place & StepsProps) {
  return (
    <div className="static-figure">
      <div className="static-figure-title">
        <RichContent source={steps.title} {...place} />
      </div>
      {steps.introduction ? (
        <RichContent source={steps.introduction} {...place} />
      ) : null}
      <ol>
        {steps.steps.map((step) => (
          <li key={step.id}>
            {step.title ? <RichContent source={step.title} {...place} /> : null}
            <RichContent source={step.content} {...place} />
          </li>
        ))}
      </ol>
      {steps.conclusion ? (
        <RichContent source={steps.conclusion} {...place} />
      ) : null}
    </div>
  );
}

/** A worked example that opens one step at a time. */
export function StepsView({
  steps,
  renderCheck,
  ...place
}: Place &
  StepsProps & { readonly renderCheck: (check: StepCheck) => ReactNode }) {
  const tools = useTools(place);
  const { show } = useContext(Board);
  const follow = useLessonLinks();
  return (
    <div className="reader-figure reader-steps" onClick={follow}>
      <Loading otherwise={<StaticSteps steps={steps} {...place} />}>
        <MountedSteps
          steps={steps}
          tools={tools}
          onShowFigure={show}
          renderCheck={renderCheck}
        />
      </Loading>
    </div>
  );
}

const hasFigure = (activity: ReaderActivity, id: string): boolean =>
  (activity.blocks ?? []).some(
    (block) => block.kind === "figure" && block.figure.id === id,
  );

/**
 * Whether a question uses the figure that already stands beside it. Otherwise it gets a copy of its
 * own, so that nobody has to scroll to another part of the lesson, and trying things out there
 * doesn't change an answer.
 */
const usesNeighbour = (
  activity: ReaderActivity,
  question: ReaderQuestion,
): boolean =>
  hasFigure(activity, question.figure!) &&
  (question.type !== "manipulative" ||
    activity.questions.filter(
      (item) => item.type === "manipulative" && item.figure === question.figure,
    ).length === 1);

/** The input of a question type of MCF 1.2, with the figure that it needs. */
export function InteractiveInput({
  question,
  activity,
  response,
  labelId,
  onChange,
  ...place
}: Place & {
  readonly question: ReaderQuestion;
  readonly activity: ReaderActivity;
  readonly response: unknown;
  readonly labelId: string;
  readonly onChange: (response: unknown) => void;
}) {
  const tools = useTools(place);
  const { handles } = useContext(Board);
  const [own, setOwn] = useState<FigureHandle>();
  const id = question.figure;
  const figure = id ? lessonFigures(place.lesson).get(id) : undefined;
  const neighbour = figure && usesNeighbour(activity, question);
  const handle = neighbour ? handles[id!] : own;
  return (
    <div className="reader-own-input">
      {figure && !neighbour ? (
        <div className="reader-figure question-figure">
          <Loading otherwise={<StaticFigure figure={figure} {...place} />}>
            <MountedFigure
              figure={figure}
              tools={tools}
              {...(question.type === "manipulative" &&
              response &&
              typeof response === "object"
                ? { parameters: response as FigureSettings }
                : {})}
              onHandle={setOwn}
            />
          </Loading>
        </div>
      ) : null}
      <Loading otherwise={null}>
        {figure && !handle ? null : (
          <MountedInput
            question={question}
            response={response}
            labelId={labelId}
            figure={handle}
            tools={tools}
            onChange={onChange}
          />
        )}
      </Loading>
    </div>
  );
}

/** The figure that another question is to be read with. Opened when wanted, unless it is beside it. */
export function QuestionFigure({
  question,
  activity,
  ...place
}: Place & {
  readonly question: ReaderQuestion;
  readonly activity: ReaderActivity;
}) {
  const tools = useTools(place);
  const [open, setOpen] = useState(false);
  const figure = lessonFigures(place.lesson).get(question.figure!);
  if (!figure || usesNeighbour(activity, question)) return null;
  return (
    <details
      className="question-figure"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        Figure
        {figure.figure.title ? (
          <>
            {": "}
            <span>
              <InlineRich source={figure.figure.title} tools={tools} />
            </span>
          </>
        ) : null}
      </summary>
      {open ? (
        <div className="reader-figure">
          <Loading otherwise={<StaticFigure figure={figure} {...place} />}>
            <MountedFigure figure={figure} tools={tools} />
          </Loading>
        </div>
      ) : null}
    </details>
  );
}

function InlineRich({
  source,
  tools,
}: {
  readonly source: string;
  readonly tools: RichTools;
}) {
  const write = useCallback(
    (target: HTMLSpanElement | null) => {
      if (target) tools.renderRich(target, source, true);
    },
    [source, tools],
  );
  return <span ref={write} />;
}
