/**
 * Figures to start from. Each one is complete: it validates, says in words what it shows, and has a
 * printed form. An author changes the numbers, the labels and the description.
 */
import type { Figure } from "./blocks";

export interface FigureTemplate {
  readonly name: string;
  readonly about: string;
  readonly figure: Figure;
}

const number = (
  id: string,
  label: string,
  [value, minimum, maximum, step]: readonly [number, number, number, number],
  unit?: string,
) => ({
  id,
  label,
  ...(unit ? { unit } : {}),
  value,
  minimum,
  maximum,
  step,
});

const templates: readonly {
  readonly name: string;
  readonly about: string;
  readonly figure: Readonly<Record<string, unknown>>;
}[] = [
  {
    name: "Function with sliders",
    about: "A graph whose shape follows its parameters.",
    figure: {
      id: "function-plot",
      title: "The sine function $y = a\\sin(bx + c)$",
      description:
        "Graph of y = a sin(bx + c) for x from -2π to 2π. Changing a stretches it, b sets how often it repeats, and c shifts it sideways.",
      parameters: [
        number("a", "Height $a$", [1, -3, 3, 0.1]),
        number("b", "Frequency $b$", [1, 0.5, 4, 0.1]),
        number("c", "Shift $c$", [0, -3, 3, 0.1]),
      ],
      definitions: [
        { id: "f", arguments: ["x"], expression: "a*sin(b*x + c)" },
        { id: "period", expression: "2*pi/b", label: "Period" },
      ],
      views: [
        {
          type: "plot",
          x: { label: "x", minimum: -6.3, maximum: 6.3 },
          y: { label: "y", minimum: -3.5, maximum: 3.5 },
          marks: [
            {
              type: "function",
              expression: "sin(x)",
              label: "sin(x)",
              emphasis: "muted",
              line: "dashed",
            },
            { type: "function", expression: "f(x)", label: "y", series: 1 },
          ],
        },
      ],
      observations: ["period"],
      fallback: {
        text: "With $a = 1$, $b = 1$ and $c = 0$ this is $y = \\sin x$, with period $2\\pi$.",
      },
    },
  },
  {
    name: "Secant and tangent",
    about: "Two points on a curve that move together.",
    figure: {
      id: "secant-tangent",
      title: "Secant and tangent of $f(x) = x^2/4$",
      description:
        "A parabola with a point P and a second point Q at the horizontal distance h. The secant through both turns into the tangent at P as h gets small.",
      parameters: [
        number("a", "Position of $P$: $a$", [1, -3, 3, 0.1]),
        number("h", "Distance to $Q$: $h$", [2, -3, 3, 0.1]),
      ],
      definitions: [
        { id: "f", arguments: ["x"], expression: "x^2/4" },
        {
          id: "secant",
          expression: "(f(a + h) - f(a))/h",
          label: "Slope of the secant",
        },
        { id: "tangent", expression: "a/2", label: "Slope of the tangent" },
      ],
      views: [
        {
          type: "plot",
          x: { label: "x", minimum: -5, maximum: 5 },
          y: { label: "y", minimum: -2, maximum: 6 },
          marks: [
            { type: "function", expression: "f(x)", label: "f(x)" },
            {
              type: "line",
              through: ["a", "f(a)"],
              slope: "tangent",
              label: "tangent",
              emphasis: "muted",
              line: "dashed",
            },
            {
              type: "line",
              through: ["a", "f(a)"],
              slope: "secant",
              label: "secant",
              series: 2,
            },
            { type: "point", x: "a", y: "f(a)", label: "P", drag: ["x"] },
            {
              type: "point",
              x: "a + h",
              y: "f(a + h)",
              label: "Q",
              series: 2,
            },
          ],
        },
      ],
      observations: ["secant", "tangent"],
      fallback: {
        text: "At $a = 1$ and $h = 2$ the secant has the slope $1$, and the tangent $0.5$.",
      },
    },
  },
  {
    name: "Riemann sum",
    about: "Rectangles under a curve, as many as you like.",
    figure: {
      id: "riemann-sum",
      title: "Area under $f(x) = 4x - x^2$",
      description:
        "A curve between 0 and 4 with n rectangles of equal width under it. More rectangles bring their total area closer to the area under the curve, 32/3.",
      parameters: [
        number("n", "Number of rectangles $n$", [8, 1, 60, 1]),
        {
          id: "rule",
          label: "Height taken at",
          type: "choice",
          value: 0,
          choices: [
            { value: 0, label: "left edge" },
            { value: 0.5, label: "middle" },
            { value: 1, label: "right edge" },
          ],
        },
      ],
      definitions: [
        { id: "f", arguments: ["x"], expression: "4*x - x^2" },
        { id: "w", expression: "4/n", label: "Width of a rectangle" },
        {
          id: "total",
          expression: "sum(i, 1, n, f((i - 1 + rule)*w)*w)",
          label: "Area of the rectangles",
        },
        { id: "exact", expression: "32/3", label: "Area under the curve" },
      ],
      views: [
        {
          type: "plot",
          x: { label: "x", minimum: 0, maximum: 4 },
          y: { label: "y", minimum: 0, maximum: 5 },
          marks: [
            {
              type: "rectangle",
              from: ["(i - 1)*w", 0],
              to: ["i*w", "f((i - 1 + rule)*w)"],
              repeat: { index: "i", from: 1, to: "n" },
              fill: true,
              series: 2,
            },
            { type: "function", expression: "f(x)", label: "f(x)" },
          ],
        },
      ],
      observations: ["total", "exact"],
      fallback: {
        text: "Eight rectangles with their height at the left edge have the area $10.5$. The area under the curve is $32/3 \\approx 10.67$.",
      },
    },
  },
  {
    name: "Vector sum",
    about: "Two arrows to drag, and their sum.",
    figure: {
      id: "vector-sum",
      title: "$\\vec a + \\vec b$",
      description:
        "Two vectors from the origin and their sum, the diagonal of the parallelogram between them. The tips of both can be dragged.",
      parameters: [
        number("ax", "$a_x$", [3, -5, 5, 0.5]),
        number("ay", "$a_y$", [1, -5, 5, 0.5]),
        number("bx", "$b_x$", [1, -5, 5, 0.5]),
        number("by", "$b_y$", [2, -5, 5, 0.5]),
      ],
      definitions: [
        { id: "sx", expression: "ax + bx", label: "$s_x$" },
        { id: "sy", expression: "ay + by", label: "$s_y$" },
        {
          id: "length",
          expression: "hypot(sx, sy)",
          label: "Length of the sum",
        },
      ],
      views: [
        {
          type: "plot",
          aspect: "equal",
          x: { label: "x", minimum: -6, maximum: 6 },
          y: { label: "y", minimum: -6, maximum: 6 },
          marks: [
            {
              type: "segment",
              from: ["ax", "ay"],
              to: ["sx", "sy"],
              line: "dashed",
              emphasis: "muted",
            },
            {
              type: "segment",
              from: ["bx", "by"],
              to: ["sx", "sy"],
              line: "dashed",
              emphasis: "muted",
            },
            { type: "arrow", from: [0, 0], to: ["ax", "ay"], label: "a" },
            {
              type: "arrow",
              from: [0, 0],
              to: ["bx", "by"],
              label: "b",
              series: 2,
            },
            {
              type: "arrow",
              from: [0, 0],
              to: ["sx", "sy"],
              label: "a + b",
              series: 3,
              emphasis: "strong",
            },
            { type: "point", x: "ax", y: "ay", drag: ["x", "y"] },
            { type: "point", x: "bx", y: "by", drag: ["x", "y"], series: 2 },
          ],
        },
      ],
      observations: ["sx", "sy", "length"],
      fallback: {
        text: "$(3, 1) + (1, 2) = (4, 3)$, a vector of length $5$.",
      },
    },
  },
  {
    name: "Matrix transformation",
    about: "What a 2 by 2 matrix does to the plane.",
    figure: {
      id: "matrix-map",
      title: "The unit square under a matrix",
      description:
        "The unit square and its image under a 2 by 2 matrix. The columns of the matrix are the images of the two edges; the area grows by the determinant.",
      parameters: [
        number("a", "$a$ (row 1, column 1)", [2, -3, 3, 0.5]),
        number("b", "$b$ (row 1, column 2)", [1, -3, 3, 0.5]),
        number("c", "$c$ (row 2, column 1)", [0, -3, 3, 0.5]),
        number("d", "$d$ (row 2, column 2)", [1, -3, 3, 0.5]),
      ],
      definitions: [
        { id: "det", expression: "a*d - b*c", label: "Determinant" },
      ],
      views: [
        {
          type: "plot",
          aspect: "equal",
          x: { label: "x", minimum: -4, maximum: 4 },
          y: { label: "y", minimum: -4, maximum: 4 },
          marks: [
            {
              type: "polygon",
              points: [
                [0, 0],
                [1, 0],
                [1, 1],
                [0, 1],
              ],
              line: "dashed",
              emphasis: "muted",
            },
            {
              type: "polygon",
              points: [
                [0, 0],
                ["a", "c"],
                ["a + b", "c + d"],
                ["b", "d"],
              ],
              fill: true,
              series: 1,
            },
            {
              type: "arrow",
              from: [0, 0],
              to: ["a", "c"],
              label: "first column",
              series: 2,
            },
            {
              type: "arrow",
              from: [0, 0],
              to: ["b", "d"],
              label: "second column",
              series: 3,
            },
          ],
        },
      ],
      observations: ["det"],
      fallback: {
        text: "The matrix with the rows $(2, 1)$ and $(0, 1)$ turns the unit square into a parallelogram of area $2$.",
      },
    },
  },
  {
    name: "Projectile",
    about: "A throw as a simulation, with a run to play.",
    figure: {
      id: "projectile",
      title: "A throw without air resistance",
      description:
        "Path of a ball thrown over level ground. The angle and the speed decide how high and how far it goes; 45 degrees goes farthest.",
      parameters: [
        number("angle", "Angle", [40, 5, 85, 1], "°"),
        number("speed", "Speed", [18, 5, 25, 1], "m/s"),
      ],
      definitions: [
        { id: "th", expression: "angle*pi/180" },
        {
          id: "range",
          expression: "speed^2*sin(2*th)/9.81",
          label: "Range",
          unit: "m",
        },
      ],
      model: {
        time: { end: 6, step: 0.01, unit: "s", cursor: 1 },
        state: [
          {
            id: "x",
            initial: 0,
            rate: "speed*cos(th)",
            label: "Distance",
            unit: "m",
          },
          { id: "y", initial: 0, rate: "vy", label: "Height", unit: "m" },
          { id: "vy", initial: "speed*sin(th)", rate: -9.81 },
        ],
        stop: "y < 0",
      },
      views: [
        {
          type: "plot",
          aspect: "equal",
          x: { label: "Distance", unit: "m", minimum: 0, maximum: 65 },
          y: { label: "Height", unit: "m", minimum: 0, maximum: 32 },
          marks: [
            {
              type: "function",
              expression: "x*tan(th) - 9.81*x^2/(2*(speed*cos(th))^2)",
              line: "dotted",
              emphasis: "muted",
              label: "whole path",
            },
            { type: "trajectory", x: "x", y: "y", label: "ball" },
            { type: "point", x: "x", y: "y" },
          ],
        },
      ],
      observations: ["x", "y", "range"],
      fallback: {
        text: "At 40 degrees and 18 m/s the ball lands after about 33 m.",
      },
    },
  },
  {
    name: "Mass on a spring",
    about: "A damped oscillation: drawing and graph of the same run.",
    figure: {
      id: "spring",
      title: "A damped spring",
      description:
        "A mass on a spring and its position against time. A stiffer spring swings faster; more damping lets the swings die out sooner.",
      parameters: [
        number("k", "Spring constant $k$", [20, 5, 60, 1], "N/m"),
        number("c", "Damping $c$", [0.5, 0, 6, 0.1], "kg/s"),
      ],
      definitions: [
        {
          id: "omega",
          expression: "sqrt(k)",
          label: "Angular frequency without damping",
          unit: "rad/s",
        },
      ],
      model: {
        time: { end: 8, step: 0.01, unit: "s" },
        state: [
          { id: "x", initial: 1, rate: "v", label: "Position", unit: "m" },
          { id: "v", initial: 0, rate: "-k*x - c*v", label: "Velocity" },
        ],
      },
      views: [
        {
          type: "diagram",
          extent: { x: [-1.2, 3], y: [-0.5, 0.9] },
          marks: [
            { type: "segment", from: [-1.1, -0.35], to: [-1.1, 0.75] },
            {
              type: "segment",
              from: [-1.1, -0.35],
              to: [2.9, -0.35],
              emphasis: "muted",
            },
            {
              type: "parametric",
              variable: "s",
              x: "-1.1 + s*(x + 2.1)",
              y: "0.15*sin(16*pi*s)",
              domain: [0, 1],
            },
            {
              type: "rectangle",
              from: ["x + 1", -0.35],
              to: ["x + 1.6", 0.35],
              fill: true,
              series: 2,
            },
          ],
        },
        {
          type: "plot",
          x: { label: "Time", unit: "s", minimum: 0, maximum: 8 },
          y: { label: "Position", unit: "m", minimum: -1.1, maximum: 1.1 },
          marks: [
            { type: "trajectory", x: "t", y: "x", label: "position" },
            { type: "point", x: "t", y: "x", series: 2 },
          ],
        },
      ],
      observations: ["x", "omega"],
      fallback: {
        text: "Without damping the mass swings with $\\omega = \\sqrt{k/m}$; with damping each swing is a little smaller than the one before.",
      },
    },
  },
  {
    name: "RC circuit",
    about: "A circuit drawing with a switch, and the voltage over time.",
    figure: {
      id: "rc-circuit",
      title: "Charging a capacitor",
      description:
        "A battery charges a capacitor through a resistor once the switch is closed. A larger resistance or capacitance makes the charging slower.",
      parameters: [
        { id: "on", label: "Switch closed", type: "boolean", value: true },
        number("R", "Resistance $R$", [2, 0.5, 10, 0.5], "kΩ"),
        number("C", "Capacitance $C$", [500, 100, 1000, 50], "µF"),
      ],
      definitions: [
        {
          id: "tau",
          expression: "R*C/1000",
          label: "Time constant $\\tau$",
          unit: "s",
        },
      ],
      model: {
        time: { end: 10, step: 0.01, unit: "s", cursor: 1 },
        state: [
          {
            id: "u",
            initial: 0,
            rate: "if(on, (9 - u)/tau, 0)",
            label: "Voltage of the capacitor",
            unit: "V",
          },
        ],
      },
      views: [
        {
          type: "circuit",
          components: [
            {
              type: "battery",
              from: [0, 3],
              to: [0, 0],
              label: "U",
              value: 9,
              unit: "V",
            },
            { type: "switch", from: [0, 0], to: [2, 0], closed: "on" },
            {
              type: "resistor",
              from: [2, 0],
              to: [5, 0],
              label: "R",
              value: "R",
              unit: "kΩ",
            },
            {
              type: "capacitor",
              from: [5, 0],
              to: [5, 3],
              label: "C",
              value: "u",
              unit: "V",
              series: 2,
            },
            { type: "wire", from: [5, 3], to: [0, 3] },
          ],
        },
        {
          type: "plot",
          x: { label: "Time", unit: "s", minimum: 0, maximum: 10 },
          y: { label: "Voltage", unit: "V", minimum: 0, maximum: 10 },
          marks: [
            {
              type: "line",
              y: 9,
              line: "dashed",
              emphasis: "muted",
              label: "9 V",
            },
            { type: "trajectory", x: "t", y: "u", label: "capacitor" },
            { type: "point", x: "t", y: "u" },
          ],
        },
      ],
      observations: ["u", "tau"],
      fallback: {
        text: "After one time constant $\\tau = RC$ the capacitor has 63% of the voltage of the battery.",
      },
    },
  },
  {
    name: "Ray diagram",
    about: "A lens, an object, and the image it makes.",
    figure: {
      id: "lens",
      title: "A converging lens",
      description:
        "An object to the left of a converging lens, two rays from its tip, and the image where they meet. Moving the object changes where the image is and how large.",
      parameters: [
        number("g", "Distance of the object", [6, 4, 10, 0.5], "cm"),
        number("f", "Focal length", [3, 2, 3.5, 0.5], "cm"),
        number("h", "Height of the object", [1.5, 0.5, 2, 0.1], "cm"),
      ],
      definitions: [
        {
          id: "b",
          expression: "f*g/(g - f)",
          label: "Distance of the image",
          unit: "cm",
        },
        { id: "m", expression: "-b/g", label: "Magnification" },
      ],
      views: [
        {
          type: "diagram",
          extent: { x: [-11, 30], y: [-9, 4] },
          marks: [
            {
              type: "segment",
              from: [-11, 0],
              to: [30, 0],
              emphasis: "muted",
            },
            {
              type: "ellipse",
              center: [0, 0],
              rx: 0.5,
              ry: 3.6,
              label: "lens",
              emphasis: "muted",
            },
            { type: "point", x: "-f", y: 0, label: "F", emphasis: "muted" },
            { type: "point", x: "f", y: 0, label: "F'", emphasis: "muted" },
            {
              type: "arrow",
              from: ["-g", 0],
              to: ["-g", "h"],
              label: "object",
              emphasis: "strong",
            },
            {
              type: "polyline",
              points: [
                ["-g", "h"],
                [0, "h"],
                ["b", "m*h"],
              ],
              series: 2,
              detail:
                "A ray parallel to the axis goes through the focal point.",
            },
            {
              type: "segment",
              from: ["-g", "h"],
              to: ["b", "m*h"],
              series: 3,
              detail: "A ray through the middle of the lens goes straight on.",
            },
            {
              type: "arrow",
              from: ["b", 0],
              to: ["b", "m*h"],
              label: "image",
              series: 1,
              line: "dashed",
              emphasis: "strong",
            },
          ],
        },
      ],
      observations: ["b", "m"],
      fallback: {
        text: "An object at twice the focal length has an image of the same size at twice the focal length, upside down.",
      },
    },
  },
  {
    name: "Titration curve",
    about: "Strong acid and strong base, with the pH.",
    figure: {
      id: "titration-curve",
      title: "Strong acid with a strong base",
      description:
        "pH of 25 mL of a strong acid while a strong base of 0.1 mol/L is added. The pH jumps at the equivalence point; a stronger acid needs more base to get there.",
      parameters: [
        number("ca", "Acid $c_a$", [0.1, 0.02, 0.15, 0.01], "mol/L"),
        number("v", "Base added", [10, 0, 50, 0.5], "mL"),
      ],
      definitions: [
        {
          id: "excess",
          arguments: ["x"],
          expression: "(ca*25 - 0.1*x)/(25 + x)",
        },
        {
          id: "pH",
          arguments: ["x"],
          expression: "-log10((excess(x) + sqrt(excess(x)^2 + 4e-14))/2)",
        },
        {
          id: "equivalence",
          expression: "ca*25/0.1",
          label: "Equivalence point",
          unit: "mL",
        },
      ],
      views: [
        {
          type: "plot",
          x: { label: "Base added", unit: "mL", minimum: 0, maximum: 50 },
          y: { label: "pH", minimum: 0, maximum: 14 },
          marks: [
            {
              type: "line",
              y: 7,
              line: "dotted",
              emphasis: "muted",
              label: "neutral",
            },
            {
              type: "line",
              x: "equivalence",
              line: "dashed",
              series: 2,
              label: "equivalence",
            },
            { type: "function", expression: "pH(x)" },
            { type: "point", x: "v", y: "pH(v)", drag: ["x"], label: "now" },
          ],
        },
      ],
      observations: [{ expression: "pH(v)", label: "pH" }, "equivalence"],
      fallback: {
        table: {
          columns: ["Base in mL", "pH"],
          rows: [
            [0, 1],
            [12.5, 1.48],
            [25, 7],
            [37.5, 12.3],
            [50, 12.52],
          ],
        },
      },
    },
  },
  {
    name: "Energy levels",
    about: "Levels, and a jump between two of them.",
    figure: {
      id: "energy-levels",
      title: "Energy levels of hydrogen",
      description:
        "The energy levels of the hydrogen atom, closer and closer together toward zero. An arrow shows the jump between two levels; its length is the energy of the photon.",
      parameters: [
        number("upper", "From level", [3, 2, 6, 1]),
        number("lower", "To level", [2, 1, 5, 1]),
      ],
      definitions: [
        { id: "E", arguments: ["n"], expression: "-13.6/n^2" },
        {
          id: "energy",
          expression: "abs(E(upper) - E(lower))",
          label: "Energy of the photon",
          unit: "eV",
        },
        {
          id: "wavelength",
          expression: "1239.84/energy",
          label: "Wavelength",
          unit: "nm",
        },
      ],
      views: [
        {
          type: "diagram",
          extent: { x: [0, 16], y: [-14.6, 1] },
          marks: [
            {
              type: "segment",
              from: [3, "E(i)"],
              to: [11, "E(i)"],
              repeat: { index: "i", from: 1, to: 6 },
            },
            {
              type: "text",
              at: [2.6, "E(i)"],
              text: "n",
              value: "i",
              align: "end",
              repeat: { index: "i", from: 1, to: 3 },
            },
            {
              type: "text",
              at: [11.4, "E(i)"],
              text: "E",
              value: "round(100*E(i))/100",
              unit: "eV",
              align: "start",
              repeat: { index: "i", from: 1, to: 3 },
            },
            {
              type: "arrow",
              from: [7, "E(upper)"],
              to: [7, "E(lower)"],
              series: 2,
              emphasis: "strong",
              when: "upper != lower",
            },
          ],
        },
      ],
      observations: ["energy", "wavelength"],
      fallback: {
        text: "From level 3 to level 2 the atom gives off a photon of 1.89 eV, which is red light of 656 nm.",
      },
    },
  },
  {
    name: "Flowchart",
    about: "Steps and decisions, laid out for you.",
    figure: {
      id: "flowchart",
      title: "Is $n$ a prime number?",
      description:
        "A flowchart that tries every divisor d from 2 up to the root of n. If one divides n, the number is not prime; if none does, it is.",
      views: [
        {
          type: "flow",
          nodes: [
            { id: "start", text: "Start with d = 2", shape: "terminal" },
            { id: "enough", text: "Is d^2 > n?", shape: "decision" },
            {
              id: "divides",
              text: "Does d divide n?",
              shape: "decision",
              detail: "Divides means that nothing is left over.",
            },
            { id: "next", text: "Add 1 to d" },
            {
              id: "prime",
              text: "n is prime",
              shape: "terminal",
              series: 3,
            },
            {
              id: "composite",
              text: "n is not prime",
              shape: "terminal",
              series: 2,
            },
          ],
          edges: [
            { from: "start", to: "enough" },
            { from: "enough", to: "prime", label: "yes" },
            { from: "enough", to: "divides", label: "no" },
            { from: "divides", to: "composite", label: "yes" },
            { from: "divides", to: "next", label: "no" },
            { from: "next", to: "enough" },
          ],
        },
      ],
      fallback: {
        text: "Try $d = 2, 3, 4, \\dots$ while $d^2 \\le n$. If one of them divides $n$, it is not prime. Otherwise it is.",
      },
    },
  },
  {
    name: "Timeline",
    about: "Events in order, each with more to read.",
    figure: {
      id: "timeline",
      title: "Early steps in computing",
      description:
        "Five events between 1837 and 1948, from Babbage's plans to the first program stored in a machine.",
      views: [
        {
          type: "timeline",
          unit: "year",
          events: [
            {
              id: "engine",
              at: 1837,
              date: "1837",
              title: "Analytical Engine",
              detail: "Babbage describes a general machine. It is never built.",
            },
            {
              id: "notes",
              at: 1843,
              date: "1843",
              title: "Lovelace's notes",
              detail: "They hold a full program for the Bernoulli numbers.",
            },
            {
              id: "turing",
              at: 1936,
              date: "1936",
              title: "Turing machine",
              detail: "Turing says what can be computed at all.",
            },
            {
              id: "war",
              range: { from: 1943, to: 1945 },
              date: "1943 to 1945",
              title: "Colossus",
              detail: "Electronic machines help to break ciphers.",
              series: 2,
            },
            {
              id: "baby",
              at: 1948,
              date: "1948",
              title: "Manchester Baby",
              detail: "The first program stored in electronic memory runs.",
            },
          ],
        },
      ],
      fallback: {
        table: {
          columns: ["Year", "Event"],
          rows: [
            ["1837", "Analytical Engine described"],
            ["1843", "Lovelace's notes"],
            ["1936", "Turing machine"],
            ["1943 to 1945", "Colossus"],
            ["1948", "Manchester Baby"],
          ],
        },
      },
    },
  },
  {
    name: "Labelled drawing",
    about: "Shapes with labels that explain themselves.",
    figure: {
      id: "labelled-drawing",
      title: "Forces on an incline",
      description:
        "A block at rest on an incline with its three forces: weight straight down, the normal force away from the surface, and friction up the slope. A steeper incline needs more friction.",
      parameters: [
        number("angle", "Angle of the incline", [25, 5, 40, 1], "°"),
      ],
      definitions: [
        { id: "q", expression: "angle*pi/180" },
        { id: "bx", expression: "5*cos(q)" },
        { id: "by", expression: "5*sin(q)" },
        {
          id: "normal",
          expression: "cos(q)",
          label: "Normal force, share of the weight",
        },
        {
          id: "friction",
          expression: "sin(q)",
          label: "Friction, share of the weight",
        },
      ],
      views: [
        {
          type: "diagram",
          extent: { x: [-1, 11], y: [-1.5, 8] },
          marks: [
            {
              type: "polygon",
              points: [
                [0, 0],
                [9, 0],
                [9, "9*tan(q)"],
              ],
              emphasis: "muted",
              fill: true,
            },
            {
              type: "angle",
              vertex: [0, 0],
              from: [1, 0],
              to: ["cos(q)", "sin(q)"],
              label: "α",
            },
            {
              type: "polygon",
              points: [
                ["bx - 0.7*cos(q)", "by - 0.7*sin(q)"],
                ["bx + 0.7*cos(q)", "by + 0.7*sin(q)"],
                [
                  "bx + 0.7*cos(q) - 1.1*sin(q)",
                  "by + 0.7*sin(q) + 1.1*cos(q)",
                ],
                [
                  "bx - 0.7*cos(q) - 1.1*sin(q)",
                  "by - 0.7*sin(q) + 1.1*cos(q)",
                ],
              ],
              label: "block",
              fill: true,
            },
            {
              type: "arrow",
              from: ["bx - 0.5*sin(q)", "by + 0.5*cos(q)"],
              to: ["bx - 0.5*sin(q)", "by + 0.5*cos(q) - 3"],
              label: "weight",
              series: 2,
              detail: "The Earth pulls straight down with $mg$.",
            },
            {
              type: "arrow",
              from: ["bx", "by"],
              to: ["bx - 3*normal*sin(q)", "by + 3*normal*cos(q)"],
              label: "normal force",
              series: 3,
              detail: "The surface pushes away from itself: $mg\\cos\\alpha$.",
            },
            {
              type: "arrow",
              from: ["bx", "by"],
              to: ["bx + 3*friction*cos(q)", "by + 3*friction*sin(q)"],
              label: "friction",
              series: 4,
              detail:
                "Friction keeps the block from sliding: $mg\\sin\\alpha$.",
            },
          ],
        },
      ],
      observations: ["normal", "friction"],
      fallback: {
        text: "The normal force is $mg\\cos\\alpha$ and the friction $mg\\sin\\alpha$. Together they balance the weight $mg$.",
      },
    },
  },
  {
    name: "Data with a fit",
    about: "Measured points, a line to adjust, and the best one.",
    figure: {
      id: "data-fit",
      title: "Length of a spring under load",
      description:
        "Six measurements of the length of a spring against its load, and a line to adjust. The sum of the squared distances says how well it fits.",
      parameters: [
        number("m", "Slope", [1, 0, 4, 0.1], "cm/N"),
        number("b", "Length without load", [10, 6, 14, 0.1], "cm"),
        {
          id: "best",
          label: "Show the best line",
          type: "boolean",
          value: false,
        },
      ],
      datasets: [
        {
          id: "d",
          columns: ["load", "len"],
          rows: [
            [0, 9.8],
            [1, 12.1],
            [2, 13.9],
            [3, 16.2],
            [4, 17.8],
            [5, 20.1],
          ],
        },
      ],
      definitions: [
        { id: "n", expression: "count(d)" },
        { id: "mx", expression: "sum(i, 1, n, cell(d, load, i))/n" },
        { id: "my", expression: "sum(i, 1, n, cell(d, len, i))/n" },
        {
          id: "slope",
          expression:
            "sum(i, 1, n, (cell(d, load, i) - mx)*(cell(d, len, i) - my))/sum(i, 1, n, (cell(d, load, i) - mx)^2)",
          label: "Best slope",
          unit: "cm/N",
        },
        {
          id: "error",
          expression:
            "sum(i, 1, n, (cell(d, len, i) - m*cell(d, load, i) - b)^2)",
          label: "Sum of squared distances",
        },
      ],
      views: [
        {
          type: "plot",
          x: { label: "Load", unit: "N", minimum: -0.5, maximum: 5.5 },
          y: { label: "Length", unit: "cm", minimum: 5, maximum: 25 },
          marks: [
            {
              type: "segment",
              from: ["cell(d, load, i)", "cell(d, len, i)"],
              to: ["cell(d, load, i)", "m*cell(d, load, i) + b"],
              repeat: { index: "i", from: 1, to: "n" },
              emphasis: "muted",
              line: "dotted",
            },
            {
              type: "data",
              dataset: "d",
              x: "load",
              y: "len",
              label: "measured",
            },
            {
              type: "function",
              expression: "m*x + b",
              label: "your line",
              series: 2,
            },
            {
              type: "function",
              expression: "slope*(x - mx) + my",
              label: "best line",
              series: 3,
              line: "dashed",
              when: "best",
            },
          ],
        },
      ],
      observations: ["error"],
      fallback: {
        table: {
          columns: ["Load in N", "Length in cm"],
          rows: [
            [0, 9.8],
            [1, 12.1],
            [2, 13.9],
            [3, 16.2],
            [4, 17.8],
            [5, 20.1],
          ],
        },
      },
    },
  },
];

// The parser's type knows only the fields of a mark that name files.
export const figureTemplates =
  templates as unknown as readonly FigureTemplate[];
