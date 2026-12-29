"use client";

/** The form of a figure of MCF 1.2: every field of the format has a control here. */
import type { Figure } from "@theoria/authoring";
import { useContext, createContext, type ReactNode } from "react";
import {
  CheckField,
  ChoiceField,
  data,
  ExpressionField,
  list,
  IdField,
  ListEditor,
  NamesField,
  NumberField,
  patched,
  RowsField,
  TextField,
  TupleField,
  type Data,
  type Path,
} from "./studio-fields";

/** Files of the draft that a figure can use. */
export const DraftFilesContext = createContext<{
  readonly images: readonly string[];
  readonly tables: readonly string[];
}>({ images: [], tables: [] });

/** What a field holds, and so which control it gets. */
type Kind =
  | "expression"
  | "condition"
  | "text"
  | "rich"
  | "number"
  | "tuple"
  | "rows"
  | "check"
  | "image"
  | readonly (string | number)[];

interface Spec {
  readonly key: string;
  readonly label: string;
  readonly kind: Kind;
  readonly hint?: string;
  /** What leaving a choice out means. */
  readonly none?: string;
}

const field = (
  key: string,
  label: string,
  kind: Kind,
  more: Omit<Spec, "key" | "label" | "kind"> = {},
): Spec => ({ key, label, kind, ...more });

/** The controls for some fields of an object, by their specs. */
function Fields({
  specs,
  value,
  set,
  path,
}: {
  readonly specs: readonly Spec[];
  readonly value: Data;
  readonly set: (patch: Data) => void;
  readonly path: Path;
}) {
  const files = useContext(DraftFilesContext);
  return (
    <div className="form-columns">
      {specs.map(({ key, label, kind, hint, none }) => {
        const shared = {
          label,
          value: value[key],
          path: [...path, key],
          onChange: (next: unknown) => set({ [key]: next }),
          ...(hint ? { hint } : {}),
        };
        if (typeof kind !== "string")
          return (
            <ChoiceField
              key={key}
              {...shared}
              options={kind}
              {...(none === undefined ? {} : { none })}
            />
          );
        switch (kind) {
          case "check":
            return (
              <CheckField
                key={key}
                label={label}
                value={value[key]}
                onChange={(next) => set({ [key]: next })}
              />
            );
          case "number":
            return <NumberField key={key} {...shared} />;
          case "expression":
          case "condition":
            return <ExpressionField key={key} {...shared} />;
          case "tuple":
            return <TupleField key={key} {...shared} />;
          case "rows":
            return <RowsField key={key} {...shared} />;
          case "rich":
            return <TextField key={key} {...shared} rows={2} />;
          case "image":
            return (
              <ChoiceField
                key={key}
                {...shared}
                options={files.images}
                none={files.images.length ? "None" : "Add one under Assets"}
              />
            );
          default:
            return <TextField key={key} {...shared} />;
        }
      })}
    </div>
  );
}

const point = "Two expressions, such as 0, a + 1";
const interval = "From and to, such as 0, 2*pi";

const domain = field("domain", "Range", "tuple", { hint: interval });
const variable = field("variable", "Variable", "text");

const markSpecs: Readonly<Record<string, readonly Spec[]>> = {
  function: [
    field("expression", "y =", "expression", { hint: "Uses x" }),
    { ...domain, hint: "Left out: the whole axis" },
    { ...variable, hint: "Left out: x" },
  ],
  parametric: [
    field("x", "x =", "expression"),
    field("y", "y =", "expression"),
    variable,
    domain,
  ],
  area: [
    field("expression", "One edge, y =", "expression"),
    field("to", "Other edge, y =", "expression", { hint: "Left out: 0" }),
    { ...domain, hint: "Left out: the whole axis" },
    { ...variable, hint: "Left out: x" },
  ],
  contour: [
    field("expression", "Height at x and y", "expression"),
    field("levels", "Levels", "tuple", { hint: "Increasing numbers" }),
  ],
  vector_field: [
    field("x", "Component x", "expression", { hint: "At the point x, y" }),
    field("y", "Component y", "expression"),
    field("columns", "Columns", "number"),
    field("rows", "Rows", "number"),
    field("length", "Length", ["proportional", "uniform"], {
      none: "proportional",
    }),
  ],
  data: [
    field("dataset", "Data", "text", { hint: "Id of the data" }),
    field("x", "x =", "expression", { hint: "Uses the columns" }),
    field("y", "y =", "expression"),
    field("as", "Drawn as", ["points", "line", "bars"], { none: "points" }),
  ],
  trajectory: [
    field("x", "x =", "expression", { hint: "Uses t and the states" }),
    field("y", "y =", "expression"),
  ],
  point: [
    field("x", "x =", "expression"),
    field("y", "y =", "expression"),
    field("drag", "Can be dragged along", "tuple", {
      hint: "x, y or both. The coordinate has to be a parameter by itself",
    }),
  ],
  segment: [
    field("from", "From", "tuple", { hint: point }),
    field("to", "To", "tuple", { hint: point }),
  ],
  arrow: [
    field("from", "From", "tuple", { hint: point }),
    field("to", "To", "tuple", { hint: point }),
  ],
  line: [
    field("x", "Upright at x =", "expression"),
    field("y", "Level at y =", "expression"),
    field("through", "Or through", "tuple", { hint: point }),
    field("slope", "with the slope", "expression"),
  ],
  polyline: [field("points", "Points", "rows", { hint: "One on a line" })],
  polygon: [field("points", "Corners", "rows", { hint: "One on a line" })],
  circle: [
    field("center", "Centre", "tuple", { hint: point }),
    field("radius", "Radius", "expression"),
  ],
  ellipse: [
    field("center", "Centre", "tuple", { hint: point }),
    field("rx", "Radius along x", "expression"),
    field("ry", "Radius along y", "expression"),
    field("rotation", "Turned by", "expression", { hint: "In radians" }),
  ],
  arc: [
    field("center", "Centre", "tuple", { hint: point }),
    field("radius", "Radius", "expression"),
    field("start", "From the angle", "expression", { hint: "In radians" }),
    field("end", "To the angle", "expression"),
  ],
  rectangle: [
    field("from", "One corner", "tuple", { hint: point }),
    field("to", "Opposite corner", "tuple", { hint: point }),
  ],
  angle: [
    field("vertex", "Vertex", "tuple", { hint: point }),
    field("from", "First side through", "tuple"),
    field("to", "Second side through", "tuple", { hint: "Counterclockwise" }),
  ],
  text: [
    field("at", "At", "tuple", { hint: point }),
    field("text", "Text", "text", { hint: "v_0 and x^2 work" }),
    field("align", "Aligned", ["start", "middle", "end"], { none: "middle" }),
  ],
  image: [
    field("source", "Picture", "image"),
    field("from", "One corner", "tuple", { hint: point }),
    field("to", "Opposite corner", "tuple", { hint: point }),
  ],
};

const point3 = "Three expressions, such as 0, a, 1";
const spaceSpecs: Readonly<Record<string, readonly Spec[]>> = {
  surface: [field("expression", "z =", "expression", { hint: "Uses x and y" })],
  curve: [
    field("x", "x =", "expression"),
    field("y", "y =", "expression"),
    field("z", "z =", "expression"),
    variable,
    domain,
  ],
  trajectory: [
    field("x", "x =", "expression"),
    field("y", "y =", "expression"),
    field("z", "z =", "expression"),
  ],
  point: [
    field("x", "x =", "expression"),
    field("y", "y =", "expression"),
    field("z", "z =", "expression"),
  ],
  segment: [
    field("from", "From", "tuple", { hint: point3 }),
    field("to", "To", "tuple", { hint: point3 }),
  ],
  arrow: [
    field("from", "From", "tuple", { hint: point3 }),
    field("to", "To", "tuple", { hint: point3 }),
  ],
  polygon: [field("points", "Corners", "rows", { hint: "One on a line" })],
  text: [
    field("at", "At", "tuple", { hint: point3 }),
    field("text", "Text", "text"),
  ],
};

const commonSpecs: readonly Spec[] = [
  field("label", "Label", "text", { hint: "v_0 and x^2 work" }),
  field("series", "Series", [1, 2, 3, 4, 5, 6], {
    none: "1",
    hint: "Marks of one series belong together",
  }),
  field("line", "Line", ["solid", "dashed", "dotted"], { none: "solid" }),
  field("emphasis", "Emphasis", ["normal", "strong", "muted"], {
    none: "normal",
  }),
];
const moreSpecs: readonly Spec[] = [
  field("value", "Value after the label", "expression"),
  field("unit", "Unit of the value", "text"),
  field("when", "Only while", "condition", { hint: "Such as a > 0" }),
  field("detail", "More, shown when it is chosen", "rich"),
];
const closed = new Set(["polygon", "circle", "ellipse", "rectangle"]);

const newMarks: Readonly<Record<string, () => Data>> = {
  function: () => ({ type: "function", expression: "x" }),
  point: () => ({ type: "point", x: 1, y: 1 }),
  arrow: () => ({ type: "arrow", from: [0, 0], to: [1, 1] }),
  segment: () => ({ type: "segment", from: [0, 0], to: [1, 1] }),
  line: () => ({ type: "line", y: 0 }),
  text: () => ({ type: "text", at: [1, 1], text: "Label" }),
  area: () => ({ type: "area", expression: "x" }),
  parametric: () => ({
    type: "parametric",
    variable: "s",
    x: "cos(s)",
    y: "sin(s)",
    domain: [0, "2*pi"],
  }),
  polyline: () => ({
    type: "polyline",
    points: [
      [0, 0],
      [1, 1],
      [2, 0],
    ],
  }),
  polygon: () => ({
    type: "polygon",
    points: [
      [0, 0],
      [2, 0],
      [1, 1],
    ],
    fill: true,
  }),
  circle: () => ({ type: "circle", center: [0, 0], radius: 1 }),
  ellipse: () => ({ type: "ellipse", center: [0, 0], rx: 2, ry: 1 }),
  arc: () => ({
    type: "arc",
    center: [0, 0],
    radius: 1,
    start: 0,
    end: "pi/2",
  }),
  rectangle: () => ({ type: "rectangle", from: [0, 0], to: [1, 1] }),
  angle: () => ({ type: "angle", vertex: [0, 0], from: [1, 0], to: [1, 1] }),
  data: () => ({ type: "data", dataset: "d", x: "x", y: "y" }),
  trajectory: () => ({ type: "trajectory", x: "t", y: "s" }),
  contour: () => ({
    type: "contour",
    expression: "x^2 + y^2",
    levels: [1, 2, 4],
  }),
  vector_field: () => ({ type: "vector_field", x: "-y", y: "x" }),
  image: () => ({ type: "image", source: "", from: [0, 0], to: [1, 1] }),
};
const newSpaceMarks: Readonly<Record<string, () => Data>> = {
  surface: () => ({ type: "surface", expression: "x*y/2" }),
  curve: () => ({
    type: "curve",
    variable: "s",
    x: "cos(s)",
    y: "sin(s)",
    z: "s/6",
    domain: [0, "2*pi"],
  }),
  point: () => ({ type: "point", x: 0, y: 0, z: 1 }),
  arrow: () => ({ type: "arrow", from: [0, 0, 0], to: [1, 1, 1] }),
  segment: () => ({ type: "segment", from: [0, 0, 0], to: [1, 1, 1] }),
  polygon: () => ({
    type: "polygon",
    points: [
      [0, 0, 0],
      [1, 0, 0],
      [0, 1, 0],
    ],
    fill: true,
  }),
  trajectory: () => ({ type: "trajectory", x: "t", y: "s", z: 0 }),
  text: () => ({ type: "text", at: [0, 0, 1], text: "Label" }),
};

const axis = (label: string) => ({ label, minimum: 0, maximum: 10 });
const newViews: Readonly<Record<string, () => Data>> = {
  plot: () => ({
    type: "plot",
    x: axis("x"),
    y: axis("y"),
    marks: [{ type: "function", expression: "x" }],
  }),
  diagram: () => ({
    type: "diagram",
    extent: { x: [-5, 5], y: [-3, 3] },
    marks: [{ type: "circle", center: [0, 0], radius: 1 }],
  }),
  space: () => ({
    type: "space",
    x: { label: "x", minimum: -2, maximum: 2 },
    y: { label: "y", minimum: -2, maximum: 2 },
    z: { label: "z", minimum: -2, maximum: 2 },
    marks: [{ type: "surface", expression: "x*y/2" }],
  }),
  flow: () => ({
    type: "flow",
    nodes: [
      { id: "one", text: "First" },
      { id: "two", text: "Second" },
    ],
    edges: [{ from: "one", to: "two" }],
  }),
  timeline: () => ({
    type: "timeline",
    unit: "year",
    events: [
      { id: "first", at: 1900, date: "1900", title: "First event" },
      { id: "second", at: 1950, date: "1950", title: "Second event" },
    ],
  }),
  circuit: () => ({
    type: "circuit",
    components: [
      { type: "battery", from: [0, 2], to: [0, 0], label: "U" },
      { type: "wire", from: [0, 0], to: [3, 0] },
      { type: "resistor", from: [3, 0], to: [3, 2], label: "R" },
      { type: "wire", from: [3, 2], to: [0, 2] },
    ],
  }),
  table: () => ({
    type: "table",
    columns: [
      { label: "$n$", expression: "n" },
      { label: "$n^2$", expression: "n^2" },
    ],
    repeat: { index: "n", from: 1, to: 5 },
  }),
};

const short = (value: unknown): string =>
  typeof value === "string" || typeof value === "number"
    ? String(value).slice(0, 48)
    : Array.isArray(value)
      ? `(${value.join(", ")})`.slice(0, 48)
      : "";

/** `repeat`: one copy for each whole number of a range. */
function Repeat({
  value,
  set,
  path,
  required,
}: {
  readonly value: unknown;
  readonly set: (value: unknown) => void;
  readonly path: Path;
  readonly required?: boolean;
}) {
  const repeat = value === undefined ? undefined : data(value);
  return (
    <>
      {required ? null : (
        <CheckField
          label="Draw several copies"
          value={repeat !== undefined}
          onChange={(on) =>
            set(on ? { index: "i", from: 1, to: 5 } : undefined)
          }
        />
      )}
      {repeat ? (
        <Fields
          specs={[
            field("index", "Count with", "text", { hint: "Such as i" }),
            field("from", "From", "expression"),
            field("to", "To", "expression"),
          ]}
          value={repeat}
          set={(patch) => set(patched(repeat, patch))}
          path={path}
        />
      ) : null}
    </>
  );
}

function Marks({
  view,
  set,
  path,
}: {
  readonly view: Data;
  readonly set: (patch: Data) => void;
  readonly path: Path;
}) {
  const space = view.type === "space";
  const specs = space ? spaceSpecs : markSpecs;
  return (
    <ListEditor
      title="Marks"
      hint="Drawn in this order, later ones on top."
      items={list(view.marks)}
      minimum={1}
      path={[...path, "marks"]}
      onChange={(marks) => set({ marks })}
      make={space ? newSpaceMarks : newMarks}
      addLabel="Add a mark"
      summary={(mark) => (
        <>
          <strong>{String(mark.type).replaceAll("_", " ")}</strong>{" "}
          {short(
            mark.label ??
              mark.text ??
              mark.expression ??
              mark.dataset ??
              mark.at ??
              mark.to ??
              mark.x,
          )}
        </>
      )}
    >
      {(mark, change, index) => {
        const at = [...path, "marks", index];
        return (
          <>
            <Fields
              specs={specs[String(mark.type)] ?? []}
              value={mark}
              set={change}
              path={at}
            />
            <Fields specs={commonSpecs} value={mark} set={change} path={at} />
            {closed.has(String(mark.type)) ? (
              <CheckField
                label="Filled"
                value={mark.fill}
                onChange={(fill) => change({ fill })}
              />
            ) : null}
            <Repeat
              value={mark.repeat}
              set={(repeat) => change({ repeat })}
              path={[...at, "repeat"]}
            />
            <details className="advanced-fields">
              <summary>Value, condition and explanation</summary>
              <Fields specs={moreSpecs} value={mark} set={change} path={at} />
            </details>
          </>
        );
      }}
    </ListEditor>
  );
}

const axisSpecs: readonly Spec[] = [
  field("label", "Label", "text"),
  field("unit", "Unit", "text"),
  field("minimum", "From", "number"),
  field("maximum", "To", "number"),
];
const plotAxisSpecs: readonly Spec[] = [
  ...axisSpecs,
  field("scale", "Scale", ["linear", "log"], { none: "linear" }),
];

function Axis({
  name,
  view,
  set,
  path,
}: {
  readonly name: "x" | "y" | "z";
  readonly view: Data;
  readonly set: (patch: Data) => void;
  readonly path: Path;
}) {
  const value = data(view[name]);
  const change = (patch: Data) => set({ [name]: patched(value, patch) });
  const plot = view.type === "plot";
  return (
    <fieldset className="studio-list">
      <legend>Axis {name}</legend>
      <Fields
        specs={plot ? plotAxisSpecs : axisSpecs}
        value={value}
        set={change}
        path={[...path, name]}
      />
      {plot && !Array.isArray(value.ticks) ? (
        <NumberField
          label="Distance of the ticks"
          hint="Left out: chosen for you"
          value={value.ticks}
          onChange={(ticks) => change({ ticks })}
          path={[...path, name, "ticks"]}
        />
      ) : null}
      {plot ? (
        <CheckField
          label="No grid lines"
          value={value.grid === false}
          onChange={(off) => change({ grid: off ? false : undefined })}
        />
      ) : null}
    </fieldset>
  );
}

const componentTypes = [
  "wire",
  "resistor",
  "capacitor",
  "inductor",
  "battery",
  "source",
  "current_source",
  "lamp",
  "switch",
  "diode",
  "ammeter",
  "voltmeter",
  "ground",
  "node",
];

function ViewFields({
  view,
  set,
  path,
}: {
  readonly view: Data;
  readonly set: (patch: Data) => void;
  readonly path: Path;
}): ReactNode {
  switch (view.type) {
    case "plot":
      return (
        <>
          <Axis name="x" view={view} set={set} path={path} />
          <Axis name="y" view={view} set={set} path={path} />
          <ChoiceField
            label="Proportions"
            value={view.aspect}
            options={[{ value: "equal", label: "Same scale on both axes" }]}
            none="Fill the space"
            onChange={(aspect) => set({ aspect })}
          />
          <Marks view={view} set={set} path={path} />
        </>
      );
    case "diagram": {
      const extent = data(view.extent);
      return (
        <>
          <Fields
            specs={[
              field("x", "Left and right", "tuple"),
              field("y", "Bottom and top", "tuple"),
            ]}
            value={extent}
            set={(patch) => set({ extent: patched(extent, patch) })}
            path={[...path, "extent"]}
          />
          <Marks view={view} set={set} path={path} />
        </>
      );
    }
    case "space": {
      const camera = data(view.camera);
      return (
        <>
          <Axis name="x" view={view} set={set} path={path} />
          <Axis name="y" view={view} set={set} path={path} />
          <Axis name="z" view={view} set={set} path={path} />
          <Fields
            specs={[
              field("azimuth", "Seen from the side, degrees", "number", {
                hint: "Left out: -60",
              }),
              field("elevation", "Seen from above, degrees", "number", {
                hint: "Left out: 30",
              }),
            ]}
            value={camera}
            set={(patch) => {
              const next = patched(camera, patch);
              set({ camera: Object.keys(next).length ? next : undefined });
            }}
            path={[...path, "camera"]}
          />
          <Marks view={view} set={set} path={path} />
        </>
      );
    }
    case "flow": {
      const nodes = list(view.nodes);
      const ids = nodes.map((node) => String(node.id));
      return (
        <>
          <ChoiceField
            label="Direction"
            value={view.direction}
            options={["right"]}
            none="down"
            onChange={(direction) => set({ direction })}
          />
          <ListEditor
            title="Boxes"
            items={nodes}
            minimum={1}
            path={[...path, "nodes"]}
            onChange={(next) => set({ nodes: next })}
            make={() => ({
              id: freshId("box", ids),
              text: "New box",
            })}
            addLabel="Add a box"
            summary={(node) => (
              <>
                <strong>{short(node.text)}</strong> {short(node.id)}
              </>
            )}
          >
            {(node, change, index) => (
              <Fields
                specs={[
                  field("id", "Id", "text"),
                  field("text", "Text", "text"),
                  field(
                    "shape",
                    "Shape",
                    ["process", "decision", "terminal", "data"],
                    { none: "process" },
                  ),
                  ...commonSpecs.filter(({ key }) =>
                    ["series", "emphasis"].includes(key),
                  ),
                  moreSpecs[3]!,
                ]}
                value={node}
                set={change}
                path={[...path, "nodes", index]}
              />
            )}
          </ListEditor>
          <ListEditor
            title="Arrows"
            items={list(view.edges)}
            path={[...path, "edges"]}
            onChange={(edges) => set({ edges: edges ?? [] })}
            make={() => ({ from: ids[0] ?? "", to: ids.at(-1) ?? "" })}
            addLabel="Add an arrow"
            summary={(edge) =>
              `${short(edge.from)} → ${short(edge.to)} ${short(edge.label)}`
            }
          >
            {(edge, change, index) => (
              <Fields
                specs={[
                  field("from", "From", ids),
                  field("to", "To", ids),
                  field("label", "Label", "text"),
                  commonSpecs[2]!,
                ]}
                value={edge}
                set={change}
                path={[...path, "edges", index]}
              />
            )}
          </ListEditor>
        </>
      );
    }
    case "timeline": {
      const events = list(view.events);
      return (
        <>
          <TextField
            label="Unit of the scale"
            value={view.unit}
            onChange={(unit) => set({ unit })}
          />
          <ListEditor
            title="Events"
            hint="In the order they happened."
            items={events}
            minimum={1}
            path={[...path, "events"]}
            onChange={(next) => set({ events: next })}
            make={() => ({
              id: freshId(
                "event",
                events.map((event) => String(event.id)),
              ),
              at: 2000,
              date: "2000",
              title: "New event",
            })}
            addLabel="Add an event"
            summary={(event) => (
              <>
                <strong>{short(event.date)}</strong> {short(event.title)}
              </>
            )}
          >
            {(event, change, index) => {
              const range =
                event.range === undefined ? undefined : data(event.range);
              return (
                <>
                  <Fields
                    specs={[
                      field("id", "Id", "text"),
                      field("title", "Title", "text"),
                      field("date", "Date as people write it", "text"),
                      ...(range
                        ? []
                        : [field("at", "Place on the scale", "number")]),
                      commonSpecs[1]!,
                      moreSpecs[3]!,
                    ]}
                    value={event}
                    set={change}
                    path={[...path, "events", index]}
                  />
                  <CheckField
                    label="It lasted a while"
                    value={range !== undefined}
                    onChange={(on) =>
                      change(
                        on
                          ? {
                              at: undefined,
                              range: {
                                from: Number(event.at ?? 0),
                                to: Number(event.at ?? 0) + 1,
                              },
                            }
                          : { range: undefined, at: range?.from ?? 0 },
                      )
                    }
                  />
                  {range ? (
                    <Fields
                      specs={[
                        field("from", "From", "number"),
                        field("to", "To", "number"),
                      ]}
                      value={range}
                      set={(patch) => change({ range: patched(range, patch) })}
                      path={[...path, "events", index, "range"]}
                    />
                  ) : null}
                </>
              );
            }}
          </ListEditor>
        </>
      );
    }
    case "circuit":
      return (
        <ListEditor
          title="Parts"
          hint="Places are column, row on a grid; rows go down. Parts connect where their ends meet."
          items={list(view.components)}
          minimum={1}
          path={[...path, "components"]}
          onChange={(components) => set({ components })}
          make={Object.fromEntries(
            componentTypes.map((type) => [
              type,
              () =>
                type === "ground" || type === "node"
                  ? { type, at: [0, 0] }
                  : {
                      type,
                      from: [0, 0],
                      to: [2, 0],
                      ...(type === "switch" ? { closed: "true" } : {}),
                    },
            ]),
          )}
          addLabel="Add a part"
          summary={(part) => (
            <>
              <strong>{String(part.type).replaceAll("_", " ")}</strong>{" "}
              {short(part.label ?? "")} {short(part.from ?? part.at)}{" "}
              {part.to ? `→ ${short(part.to)}` : ""}
            </>
          )}
        >
          {(part, change, index) => (
            <Fields
              specs={[
                ...(part.type === "ground" || part.type === "node"
                  ? [field("at", "At", "tuple")]
                  : [
                      field("from", "From", "tuple"),
                      field(
                        "to",
                        ["battery", "source", "current_source"].includes(
                          String(part.type),
                        )
                          ? "To, the plus side"
                          : "To",
                        "tuple",
                      ),
                    ]),
                ...(part.type === "switch"
                  ? [
                      field("closed", "Closed while", "condition", {
                        hint: "Such as the name of an on/off parameter",
                      }),
                    ]
                  : []),
                field("label", "Label", "text"),
                field("value", "Value", "expression"),
                field("unit", "Unit", "text"),
                commonSpecs[1]!,
                commonSpecs[3]!,
                moreSpecs[3]!,
              ]}
              value={part}
              set={change}
              path={[...path, "components", index]}
            />
          )}
        </ListEditor>
      );
    case "table":
      return (
        <>
          <Repeat
            required
            value={view.repeat}
            set={(repeat) => set({ repeat })}
            path={[...path, "repeat"]}
          />
          <ListEditor
            title="Columns"
            items={list(view.columns)}
            minimum={1}
            path={[...path, "columns"]}
            onChange={(columns) => set({ columns })}
            make={() => ({ label: "New column", expression: "0" })}
            addLabel="Add a column"
            summary={(column) =>
              `${short(column.label)}: ${short(column.expression)}`
            }
          >
            {(column, change, index) => (
              <Fields
                specs={[
                  field("label", "Heading", "text"),
                  field("expression", "Value", "expression"),
                  field("unit", "Unit", "text"),
                ]}
                value={column}
                set={change}
                path={[...path, "columns", index]}
              />
            )}
          </ListEditor>
        </>
      );
    default:
      return null;
  }
}

/** A name that expressions can use, and that isn't taken. */
export function freshId(base: string, taken: readonly string[]): string {
  let id = base;
  for (let count = 2; taken.includes(id); count++) id = `${base}${count}`;
  return id;
}

export function FigureForm({
  figure,
  onChange,
}: {
  readonly figure: Figure;
  readonly onChange: (figure: Figure) => void;
}) {
  const value = figure as unknown as Data;
  const set = (patch: Data) => onChange(patched(figure, patch));
  const model = figure.model === undefined ? undefined : data(figure.model);
  const time = data(model?.time);
  const fallback = data(figure.fallback);
  const table = fallback.table === undefined ? undefined : data(fallback.table);
  const files = useContext(DraftFilesContext);
  const names = [
    ...list(value.parameters),
    ...list(value.definitions),
    ...list(value.datasets),
    ...list(model?.state),
  ].map((item) => String(item.id));
  const setFallback = (patch: Data) => {
    const next = patched(fallback, patch);
    set({ fallback: Object.keys(next).length ? next : undefined });
  };
  return (
    <>
      <div className="form-columns">
        <IdField
          label="Id"
          value={figure.id}
          onChange={(id) => set({ id })}
          path={["id"]}
          hint="Questions and steps find the figure by it."
        />
        <TextField
          label="Title"
          value={figure.title}
          onChange={(title) => set({ title })}
          path={["title"]}
        />
      </div>
      <TextField
        required
        rows={3}
        label="Description (required)"
        value={figure.description}
        onChange={(description) => set({ description })}
        path={["description"]}
        hint={
          figure.description.length < 60
            ? "Say what is shown and what changing it does, for someone who can’t see it. One or two sentences."
            : "Read out to people who can’t see the figure, and printed under it."
        }
      />

      <ListEditor
        title="Parameters"
        hint="What the learner can change. Each one gets a control."
        items={list(value.parameters)}
        path={["parameters"]}
        onChange={(parameters) => set({ parameters })}
        make={{
          number: () => ({
            id: freshId("a", names),
            label: "New parameter",
            value: 1,
            minimum: 0,
            maximum: 10,
            step: 0.5,
          }),
          "on or off": () => ({
            id: freshId("on", names),
            label: "New switch",
            type: "boolean",
            value: false,
          }),
          choice: () => ({
            id: freshId("choice", names),
            label: "New choice",
            type: "choice",
            value: 1,
            choices: [
              { value: 1, label: "First" },
              { value: 2, label: "Second" },
            ],
          }),
        }}
        addLabel="Add a parameter"
        summary={(item) => (
          <>
            <strong>{short(item.id)}</strong> {short(item.label)}
          </>
        )}
      >
        {(item, change, index) => {
          const path = ["parameters", index];
          return (
            <>
              <Fields
                specs={[
                  field("id", "Name in expressions", "text"),
                  field("label", "Label", "text"),
                ]}
                value={item}
                set={change}
                path={path}
              />
              {item.type === "boolean" ? (
                <CheckField
                  label="On at the start"
                  value={item.value}
                  onChange={(on) => change({ value: on ?? false })}
                />
              ) : item.type === "choice" ? (
                <>
                  <ChoiceField
                    label="At the start"
                    value={item.value}
                    options={list(item.choices).map((choice) => ({
                      value: Number(choice.value),
                      label: String(choice.label),
                    }))}
                    onChange={(next) => change({ value: next })}
                    path={[...path, "value"]}
                  />
                  <ListEditor
                    title="Choices"
                    hint="The value is a number, so that expressions can use it."
                    items={list(item.choices)}
                    minimum={2}
                    path={[...path, "choices"]}
                    onChange={(choices) => change({ choices })}
                    make={() => ({
                      value: list(item.choices).length + 1,
                      label: "New choice",
                    })}
                    addLabel="Add a choice"
                    summary={(choice) =>
                      `${short(choice.value)}: ${short(choice.label)}`
                    }
                  >
                    {(choice, changeChoice, at) => (
                      <Fields
                        specs={[
                          field("value", "Value", "number"),
                          field("label", "Label", "text"),
                        ]}
                        value={choice}
                        set={changeChoice}
                        path={[...path, "choices", at]}
                      />
                    )}
                  </ListEditor>
                </>
              ) : (
                <Fields
                  specs={[
                    field("value", "At the start", "number"),
                    field("minimum", "Smallest", "number"),
                    field("maximum", "Largest", "number"),
                    field("step", "Step", "number"),
                    field("unit", "Unit", "text"),
                  ]}
                  value={item}
                  set={change}
                  path={path}
                />
              )}
            </>
          );
        }}
      </ListEditor>

      <ListEditor
        title="Definitions"
        hint="Quantities and functions that views use. Each one can use the ones before it."
        items={list(value.definitions)}
        path={["definitions"]}
        onChange={(definitions) => set({ definitions })}
        make={{
          value: () => ({ id: freshId("c", names), expression: "1" }),
          function: () => ({
            id: freshId("f", names),
            arguments: ["x"],
            expression: "x^2",
          }),
        }}
        addLabel="Add a definition"
        summary={(item) => (
          <code>
            {short(item.id)}
            {Array.isArray(item.arguments)
              ? `(${item.arguments.join(", ")})`
              : ""}{" "}
            = {short(item.expression)}
          </code>
        )}
      >
        {(item, change, index) => (
          <>
            <Fields
              specs={[
                field("id", "Name", "text"),
                field("expression", "=", "expression"),
              ]}
              value={item}
              set={change}
              path={["definitions", index]}
            />
            <div className="form-columns">
              <NamesField
                label="Arguments"
                hint="Such as x, y. Left out: a value"
                value={item.arguments}
                onChange={(next) => change({ arguments: next })}
                path={["definitions", index, "arguments"]}
              />
              <TextField
                label="Label"
                value={item.label}
                onChange={(label) => change({ label })}
              />
              <TextField
                label="Unit"
                value={item.unit}
                onChange={(unit) => change({ unit })}
              />
            </div>
          </>
        )}
      </ListEditor>

      <fieldset className="studio-list">
        <legend>Simulation</legend>
        <CheckField
          label="Something changes over time"
          value={model !== undefined}
          onChange={(on) =>
            set({
              model: on
                ? {
                    time: { end: 10, step: 0.01, unit: "s" },
                    state: [
                      {
                        id: freshId("s", names),
                        initial: 1,
                        rate: `-${freshId("s", names)}`,
                      },
                    ],
                  }
                : undefined,
            })
          }
        />
        {model ? (
          <>
            <Fields
              specs={[
                field("end", "Runs until", "number"),
                field("step", "In steps of", "number", {
                  hint: "Small enough that half of it looks the same",
                }),
                field("unit", "Unit of time", "text"),
                field("cursor", "Shown at the start", "number", {
                  hint: "Left out: 0",
                }),
              ]}
              value={time}
              set={(patch) =>
                set({ model: patched(model, { time: patched(time, patch) }) })
              }
              path={["model", "time"]}
            />
            <ListEditor
              title="States"
              hint="What the simulation keeps track of. t is the time. Either every state has a rate of change, or every state has a next value."
              items={list(model.state)}
              minimum={1}
              path={["model", "state"]}
              onChange={(state) => set({ model: patched(model, { state }) })}
              make={() =>
                list(model.state).some((state) => "next" in state)
                  ? { id: freshId("s", names), initial: 0, next: 0 }
                  : { id: freshId("s", names), initial: 0, rate: 0 }
              }
              addLabel="Add a state"
              summary={(state) => (
                <code>
                  {short(state.id)}: {short(state.rate ?? state.next)}
                </code>
              )}
            >
              {(state, change, index) => (
                <Fields
                  specs={[
                    field("id", "Name", "text"),
                    field("initial", "At the start", "expression"),
                    field("rate", "Rate of change", "expression"),
                    field("next", "Or next value", "expression"),
                    field("label", "Label", "text"),
                    field("unit", "Unit", "text"),
                  ]}
                  value={state}
                  set={change}
                  path={["model", "state", index]}
                />
              )}
            </ListEditor>
            <ExpressionField
              label="Stop when"
              hint="Such as y < 0. Left out: it runs to the end"
              value={model.stop}
              onChange={(stop) => set({ model: patched(model, { stop }) })}
              path={["model", "stop"]}
            />
          </>
        ) : null}
      </fieldset>

      <ListEditor
        title="Data"
        hint="Measured values that a mark can draw and expressions can use."
        items={list(value.datasets)}
        path={["datasets"]}
        onChange={(datasets) => set({ datasets })}
        make={() => ({
          id: freshId("d", names),
          columns: ["x", "y"],
          rows: [
            [0, 0],
            [1, 1],
          ],
        })}
        addLabel="Add data"
        summary={(item) => (
          <>
            <strong>{short(item.id)}</strong> {short(item.columns)}
          </>
        )}
      >
        {(item, change, index) => (
          <>
            <div className="form-columns">
              <TextField
                label="Id"
                value={item.id}
                onChange={(id) => change({ id })}
                path={["datasets", index, "id"]}
              />
              <NamesField
                label="Columns"
                value={item.columns}
                onChange={(columns) => change({ columns })}
                path={["datasets", index, "columns"]}
              />
              <ChoiceField
                label="From a file"
                value={item.source}
                options={files.tables}
                none="No, written here"
                hint="A CSV file from Assets, with the columns in its first line"
                onChange={(source) =>
                  change(
                    source === undefined
                      ? { source, rows: [[0, 0]] }
                      : { source, rows: undefined },
                  )
                }
                path={["datasets", index, "source"]}
              />
            </div>
            {item.source === undefined ? (
              <RowsField
                label="Rows"
                hint="One on a line, values separated by commas. Leave a value out where it is missing."
                value={item.rows}
                read={(part) =>
                  part === ""
                    ? null
                    : Number.isFinite(Number(part))
                      ? Number(part)
                      : part
                }
                onChange={(rows) => change({ rows: rows ?? [] })}
                path={["datasets", index, "rows"]}
              />
            ) : null}
          </>
        )}
      </ListEditor>

      <ListEditor
        title="Views"
        hint="What is drawn. All views show the same parameters."
        items={figure.views as unknown as readonly Data[]}
        minimum={1}
        path={["views"]}
        onChange={(views) => set({ views })}
        make={newViews}
        addLabel="Add a view"
        summary={(view, index) => (
          <>
            <strong>
              {index + 1}. {String(view.type)}
            </strong>{" "}
            {short(view.title)}
          </>
        )}
      >
        {(view, change, index) => (
          <>
            <div className="form-columns">
              <TextField
                label="Title of the view"
                value={view.title}
                onChange={(title) => change({ title })}
              />
              <TextField
                label="Description of the view"
                value={view.description}
                onChange={(description) => change({ description })}
              />
            </div>
            <ViewFields view={view} set={change} path={["views", index]} />
          </>
        )}
      </ListEditor>

      <ListEditor
        title="Readouts"
        hint="Values shown as numbers next to the controls."
        items={(figure.observations ?? []).map((item) =>
          typeof item === "string" ? { name: item } : data(item),
        )}
        path={["observations"]}
        onChange={(items) =>
          set({
            observations: items?.map((item) => item.name ?? item),
          })
        }
        make={{
          "one that has a name": () => ({ name: names[0] ?? "" }),
          "a new expression": () => ({ expression: "1", label: "New value" }),
        }}
        addLabel="Add a readout"
        summary={(item) => short(item.name ?? item.label)}
      >
        {(item, change, index) =>
          "name" in item ? (
            <ChoiceField
              label="Show"
              value={item.name}
              options={[
                ...names.filter(
                  (name) =>
                    !list(value.datasets).some((set_) => set_.id === name),
                ),
                ...(model ? ["t"] : []),
              ]}
              onChange={(name) => change({ name: name ?? "" })}
              path={["observations", index]}
            />
          ) : (
            <Fields
              specs={[
                field("label", "Label", "text"),
                field("expression", "Value", "expression"),
                field("unit", "Unit", "text"),
              ]}
              value={item}
              set={change}
              path={["observations", index]}
            />
          )
        }
      </ListEditor>

      <fieldset className="studio-list">
        <legend>Printed form</legend>
        <p className="studio-hint">
          {Object.keys(fallback).length
            ? "Shown on paper, in readers without interactive figures, and in the 1.1 version."
            : "This figure has none yet. Add a picture, a sentence or a small table that says the main thing without moving anything: it is what people get on paper, in other readers, and in the 1.1 version."}
        </p>
        <Fields
          specs={[
            field("image", "Picture", "image"),
            field("text", "Text", "rich"),
          ]}
          value={fallback}
          set={setFallback}
          path={["fallback"]}
        />
        <CheckField
          label="A table"
          value={table !== undefined}
          onChange={(on) =>
            setFallback({
              table: on
                ? { columns: ["First", "Second"], rows: [[1, 2]] }
                : undefined,
            })
          }
        />
        {table ? (
          <>
            <TupleField
              label="Headings"
              hint="Separated by |"
              separator="|"
              value={table.columns}
              onChange={(columns) =>
                setFallback({ table: patched(table, { columns }) })
              }
              path={["fallback", "table", "columns"]}
            />
            <RowsField
              label="Rows"
              hint="One on a line, entries separated by |"
              separator="|"
              value={table.rows}
              onChange={(rows) =>
                setFallback({ table: patched(table, { rows }) })
              }
              path={["fallback", "table", "rows"]}
            />
          </>
        ) : null}
      </fieldset>
      <TextField
        rows={2}
        label="Caption"
        value={figure.caption}
        onChange={(caption) => set({ caption })}
        path={["caption"]}
      />
    </>
  );
}
