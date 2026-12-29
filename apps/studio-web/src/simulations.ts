import type { Simulation } from "@hypomnema/renderer/simulation";

/** Starting points. Each says what it assumes. Authors can change everything afterwards. */
export const TEMPLATES: { name: string; about: string; scene: Simulation }[] = [
  {
    name: "Function",
    about: "See how numbers change a curve",
    scene: {
      title: "A wave",
      controls: [
        { name: "a", label: "Height", value: 1, min: 0, max: 3 },
        { name: "b", label: "Speed", value: 1, min: 0, max: 5 },
        { name: "c", label: "Shift", value: 0, min: -3, max: 3 },
      ],
      curves: [{ label: "Wave", formula: "a*sin(b*x + c)" }],
      from: -6,
      to: 6,
    },
  },
  {
    name: "Slope of a curve",
    about: "Move a point and watch its tangent",
    scene: {
      title: "The slope at a point",
      controls: [{ name: "p", label: "Point", value: 2, min: -3, max: 3 }],
      function: "x^3/3 - x",
      curves: [
        { label: "Curve", formula: "f(x)" },
        { label: "Tangent", formula: "f(p) + f'(p)*(x - p)" },
      ],
      from: -3,
      to: 3,
    },
  },
  {
    name: "Gradient descent",
    about: "Walk down a curve step by step",
    scene: {
      title: "Gradient descent",
      note: "Each step moves against the slope. Every step has the same learning rate.",
      controls: [
        { name: "r", label: "Learning rate", value: 0.1, min: 0, max: 1.1 },
        { name: "s", label: "Start", value: 4, min: -5, max: 5 },
      ],
      function: "x^2",
      curves: [{ label: "Loss", formula: "f(x)" }],
      from: -5,
      to: 5,
      steps: {
        count: 20,
        values: [{ name: "w", start: "s", next: "w - r*f'(w)" }],
        results: [{ label: "Loss", formula: "f(w)" }],
        point: { x: "w", y: "f(w)" },
      },
    },
  },
  {
    name: "Finding a zero",
    about: "Newton's method",
    scene: {
      title: "Newton's method",
      note: "Each step follows the tangent to where it crosses zero. It can fail where the curve is flat.",
      controls: [{ name: "s", label: "Start", value: 3, min: 0.5, max: 4 }],
      function: "x^2 - 2",
      curves: [
        { label: "Curve", formula: "f(x)" },
        { label: "Zero", formula: "0" },
      ],
      from: 0,
      to: 4,
      steps: {
        count: 6,
        values: [{ name: "w", start: "s", next: "w - f(w)/f'(w)" }],
        results: [{ label: "Distance from zero", formula: "abs(f(w))" }],
        point: { x: "w", y: "f(w)" },
      },
    },
  },
  {
    name: "Bell curve",
    about: "Average and spread of a normal distribution",
    scene: {
      title: "The normal distribution",
      controls: [
        { name: "m", label: "Average", value: 0, min: -3, max: 3 },
        { name: "s", label: "Spread", value: 1, min: 0.3, max: 3 },
      ],
      function: "exp(-((x - m)/s)^2/2) / (s*sqrt(2*pi))",
      curves: [
        { label: "Density", formula: "f(x)" },
        { label: "Average 0, spread 1", formula: "exp(-x^2/2) / sqrt(2*pi)" },
      ],
      from: -8,
      to: 8,
    },
  },
  {
    name: "Growth with a limit",
    about: "A population that fills its space",
    scene: {
      title: "Growth with a limit",
      note: "The population grows by the same rate in every step, slowed down as it nears the limit.",
      controls: [
        { name: "r", label: "Growth rate", value: 0.3, min: 0, max: 3 },
        { name: "k", label: "Limit", value: 100, min: 10, max: 200 },
        { name: "s", label: "At the start", value: 5, min: 1, max: 50 },
      ],
      steps: {
        count: 50,
        values: [{ name: "n", start: "s", next: "n + r*n*(1 - n/k)" }],
        results: [{ label: "Population", formula: "n" }],
      },
    },
  },
  {
    name: "Throwing a ball",
    about: "Its path through the air",
    scene: {
      title: "Throwing a ball",
      note: "Without air. Steps of 0.05 seconds, with gravity of 9.81 m/s² downwards. Lengths are in meters, and the ground is at height 0.",
      controls: [
        { name: "v", label: "Speed (m/s)", value: 15, min: 1, max: 30 },
        { name: "a", label: "Angle (degrees)", value: 45, min: 0, max: 90 },
      ],
      steps: {
        count: 40,
        values: [
          { name: "distance", start: "0", next: "distance + 0.05*v*cos(a*pi/180)" },
          { name: "height", start: "0", next: "height + 0.05*up - 9.81*0.05^2/2" },
          { name: "up", start: "v*sin(a*pi/180)", next: "up - 9.81*0.05" },
        ],
        point: { x: "distance", y: "height" },
      },
    },
  },
];
