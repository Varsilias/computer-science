const scenarioSelect = document.getElementById("scenarioSelect");
const scenarioDesc = document.getElementById("scenarioDesc");
const scenarioObserve = document.getElementById("scenarioObserve");
const scenarioWhy = document.getElementById("scenarioWhy");
const resetScenarioBtn = document.getElementById("resetScenarioBtn");

/**********************
 * GLOBAL CONSTANTS
 **********************/
const CACHE_LINE_SIZE = 16; // 16 ints per cache line
const ARRAY_LENGTH = 128;

/**********************
 * MODE
 **********************/
let mode = "instruction"; // "instruction" | "cache"

/**********************
 * ACCESS PATTERNS
 **********************/

const AccessPattern = {
  SEQUENTIAL: "sequential",
  STRIDED: "strided",
};

/**********************
 * STRUCT MODEL (FOR LAYOUT SCENARIOS)
 **********************/

const StructLayouts = {
  PACKED_4INT: {
    name: "Packed struct (4 x int32)",
    fields: ["a", "b", "c", "d"],
    fieldSize: 4, // bytes
  },
};

const C1Layouts = {
  AOS: {
    name: "Array of Structs (AoS)",
    fieldsPerStruct: 2, // x, y
    order: "interleaved",
  },
  SOA: {
    name: "Struct of Arrays (SoA)",
    fieldsPerStruct: 2,
    order: "grouped",
  },
};

/**********************
 * SCENARIOS
 **********************/

const Scenarios = {
  A1_SEQUENTIAL: {
    name: "A1: Sequential Array Access",
    description: "Access array sequentially with stride = 1.",
    observe:
      "After the first cache miss, most subsequent accesses hit the same cache line until the pointer moves to the next line.",
    why: "This mirrors tight loops over arrays. Sequential access maximizes spatial locality and is the fastest access pattern on modern CPUs.",
    stride: 1,
    resetCacheIndex: true,
  },

  A2_STRIDE_WITHIN_CACHE_LINE: {
    name: "A2: Stride Within Cache Line",
    description:
      "Access array elements with a stride smaller than a cache line.",
    observe:
      "Even though elements are skipped, multiple accesses still land within the same cache line before a miss occurs.",
    why: "Cache lines are fetched as a whole. As long as accesses stay within a cache line, memory access remains cheap.",
    stride: CACHE_LINE_SIZE / 2, // 8
    resetCacheIndex: true,
  },

  A3_STRIDE_ACROSS_CACHE_LINES: {
    name: "A3: Stride Across Cache Lines",
    description:
      "Access array elements with a stride larger than a cache line.",
    observe:
      "Almost every access causes a cache miss because each access jumps to a new cache line.",
    why: "Large strides defeat spatial locality. This explains why sparse access patterns are often memory-bound.",
    stride: CACHE_LINE_SIZE * 2, // 32
    resetCacheIndex: true,
  },

  B1_PACKED_STRUCT_SINGLE_LINE: {
    name: "B1: Packed Struct (Fits in Cache Line)",
    description: "All struct fields fit within a single cache line.",
    observe:
      "Accessing one field implicitly loads all other fields into cache.",
    why: "Good struct layout improves performance because related data travels together in a single cache fetch.",
    type: "struct",
    structLayout: StructLayouts.PACKED_4INT,
    resetCacheIndex: true,
  },

  B2_MISALIGNED_STRUCT_TWO_LINES: {
    name: "B2: Misaligned Struct (Spans Two Lines)",
    description:
      "Struct starts near the end of a cache line and spills into the next.",
    observe:
      "Accessing the struct requires loading two cache lines instead of one.",
    why: "Misalignment increases memory traffic. A single logical access can become two physical memory fetches.",
    type: "struct",
    structLayout: StructLayouts.PACKED_4INT,
    startOffset: CACHE_LINE_SIZE - 2,
    resetCacheIndex: true,
  },

  B3_PADDED_STRUCT_ALIGNED: {
    name: "B3: Padded Struct (Aligned)",
    description: "Struct is padded to align cleanly within a cache line.",
    observe:
      "The struct fits neatly inside one cache line, avoiding split accesses.",
    why: "Padding trades memory for performance. This is often a deliberate and worthwhile optimization.",
    type: "struct",
    structLayout: StructLayouts.PACKED_4INT,
    startOffset: 0,
    paddedSize: CACHE_LINE_SIZE,
    resetCacheIndex: true,
  },

  C1_AOS: {
    name: "C1: Array of Structs (AoS)",
    description: "Struct fields are interleaved in memory (x,y,x,y,...).",
    observe:
      "Accessing only one field still pulls in unused neighboring fields.",
    why: "AoS layouts can waste cache bandwidth when only a subset of fields is used.",
    type: "layout",
    layout: C1Layouts.AOS,
    accessedField: "x",
    resetCacheIndex: true,
  },

  C1_SOA: {
    name: "C1: Struct of Arrays (SoA)",
    description: "Each field is stored in its own contiguous array.",
    observe:
      "Only the accessed field occupies cache space; unrelated fields stay out of cache.",
    why: "SoA layouts improve cache efficiency when operating on a single field across many elements.",
    type: "layout",
    layout: C1Layouts.SOA,
    accessedField: "x",
    resetCacheIndex: true,
  },
};

/**********************
 * CPU MODEL (CONCEPTUAL)
 **********************/

const CPU = {
  cores: [
    {
      id: 0,
      components: {
        fetch: true,
        decode: true,
        registers: true,
        alu: true,
        loadStore: true,
        l1: true,
        l2: true,
      },
    },
    {
      id: 1,
      components: {
        fetch: true,
        decode: true,
        registers: true,
        alu: true,
        loadStore: true,
        l1: true,
        l2: true,
      },
    },
  ],
  shared: {
    l3: true,
  },
};

/**********************
 * STATE
 **********************/
const state = {
  // instruction simulation
  registers: [],
  escapeX: false,
  stack: [],
  heap: [],

  // cache simulation
  cacheIndex: 0,
  stride: 1,
  cacheHits: 0,
  cacheMisses: 0,
  access: {
    index: null,
    lineIndex: null,
    offset: null,
  },

  // memory
  ram: [],
  l1: [],
  accessPattern: AccessPattern.SEQUENTIAL,

  // struct overlay (layout visualization only)
  structOverlay: {
    active: false,
    startIndex: null, // global index
    size: null, // in slots (ints)
    paddedSize: null, // total occupied slots (including padding)

    layout: null, // AoS or SoA
    accessedField: null, // "x"
  },
};

/**********************
 * INITIALIZE RAM (ARRAY)
 **********************/
function initRAM() {
  state.ram = [];
  state.l1 = [];
  state.cacheIndex = 0;

  for (let i = 0; i < ARRAY_LENGTH; i += CACHE_LINE_SIZE) {
    state.ram.push({
      id: `line-${i / CACHE_LINE_SIZE}`,
      baseIndex: i, // IMPORTANT for overlays
      values: Array.from({ length: CACHE_LINE_SIZE }, (_, j) => i + j),
    });
  }

  renderRAM();
  renderL1();
}

initRAM();

/**********************
 * IR (instruction mode)
 **********************/
const ir = [
  { op: "LOAD", target: "a" },
  { op: "LOAD", target: "b" },
  { op: "ADD" },
  { op: "STORE", target: "x" },
];

let irPointer = 0;

/**********************
 * RULE ENGINE (FOUNDATION)
 **********************/

const RuleType = {
  ALLOCATE: "ALLOCATE",
  LOAD: "LOAD",
  STORE: "STORE",
  ADD: "ADD",
  ESCAPE: "ESCAPE",
};

class Rule {
  constructor(type, payload = {}) {
    this.type = type;
    this.payload = payload;
  }
}

let ruleQueue = [];

function executeRule(rule) {
  switch (rule.type) {
    case RuleType.LOAD:
      // future: unified LOAD logic
      break;

    case RuleType.ADD:
      // future: arithmetic rules
      break;

    case RuleType.STORE:
      // future: placement rules
      break;

    case RuleType.ESCAPE:
      // future: escape analysis
      break;
  }
}

/**********************
 * ELEMENTS
 **********************/
const stepBtn = document.getElementById("stepBtn");
const cacheStepBtn = document.getElementById("cacheStepBtn");
const escapeToggle = document.getElementById("escapeToggle");
const strideSlider = document.getElementById("strideSlider");
const strideValue = document.getElementById("strideValue");

const hitCount = document.getElementById("hitCount");
const missCount = document.getElementById("missCount");

/**********************
 * EVENT WIRING
 **********************/
escapeToggle.addEventListener("change", () => {
  state.escapeX = escapeToggle.checked;
});

strideSlider.addEventListener("input", () => {
  state.stride = Number(strideSlider.value);
  strideValue.textContent = state.stride;

  state.accessPattern =
    state.stride === 1 ? AccessPattern.SEQUENTIAL : AccessPattern.STRIDED;
});
/**********************
 * RENDER HELPERS
 **********************/
function renderRAM() {
  const ram = document.getElementById("ramLines");
  ram.innerHTML = "";

  state.ram.forEach((line) => {
    const el = document.createElement("div");
    el.className = "cache-line";

    const label = document.createElement("div");
    label.className = "cache-line-label";
    label.textContent = "Cache Line";

    el.appendChild(label);

    line.values.forEach((v, idx) => {
      const val = document.createElement("div");
      val.className = "value";
      val.textContent = v;

      // active access pointer
      if (state.access.index === v) {
        val.classList.add("active-access");
        val.title = `Accessed index ${v} (offset ${state.access.offset})`;
      }

      // NEW: struct overlay highlight
      if (
        state.structOverlay.active &&
        v >= state.structOverlay.startIndex &&
        v < state.structOverlay.startIndex + state.structOverlay.size
      ) {
        val.classList.add("struct-field");
      }

      // struct overlay: padding
      //   if (
      //     state.structOverlay.active &&
      //     state.structOverlay.paddedSize &&
      //     v >= state.structOverlay.startIndex + state.structOverlay.size &&
      //     v < state.structOverlay.startIndex + state.structOverlay.paddedSize
      //   ) {
      //     val.classList.add("struct-padding");
      //   }

      // C1: AoS vs SoA visualization
      if (state.structOverlay.active && state.structOverlay.layout) {
        const fieldIndex =
          state.structOverlay.layout.order === "interleaved"
            ? v % state.structOverlay.layout.fieldsPerStruct
            : Math.floor(
                v / (ARRAY_LENGTH / state.structOverlay.layout.fieldsPerStruct)
              ) === 0
            ? 0
            : 1;

        if (fieldIndex === 0) {
          val.classList.add("struct-field"); // accessed field (x)
        } else {
          val.classList.add("struct-padding"); // unused field (y)
        }
      }

      el.appendChild(val);
    });

    ram.appendChild(el);
  });
}

function renderL1() {
  const l1 = document.getElementById("l1Lines");
  l1.innerHTML = "";

  state.l1.forEach((line) => {
    if (!line || !Array.isArray(line.values)) return;

    const el = document.createElement("div");
    el.className = "cache-line";

    const label = document.createElement("div");
    label.className = "cache-line-label";
    label.textContent = "Cache Line";

    el.appendChild(label);

    line.values.forEach((v) => {
      const val = document.createElement("div");
      val.className = "value";
      val.textContent = v;

      if (
        state.structOverlay.active &&
        v >= state.structOverlay.startIndex &&
        v < state.structOverlay.startIndex + state.structOverlay.size
      ) {
        val.classList.add("struct-field");
      }

      if (
        state.structOverlay.active &&
        state.structOverlay.paddedSize &&
        v >= state.structOverlay.startIndex + state.structOverlay.size &&
        v < state.structOverlay.startIndex + state.structOverlay.paddedSize
      ) {
        val.classList.add("struct-padding");
      }

      el.appendChild(val);
    });

    l1.appendChild(el);
  });
}

function renderRegisters() {
  const regs = document.getElementById("cpuRegValues");
  regs.innerHTML = "";

  state.registers.forEach((v) => {
    const val = document.createElement("div");
    val.className = "value";
    val.textContent = v;
    regs.appendChild(val);
  });
}

function renderStack() {
  const el = document.getElementById("stack");
  el.querySelectorAll(".value").forEach((v) => v.remove());

  state.stack.forEach((v) => {
    const val = document.createElement("div");
    val.className = "value";
    val.textContent = v;
    el.appendChild(val);
  });
}

function renderHeap() {
  const el = document.getElementById("heap");
  el.querySelectorAll(".value").forEach((v) => v.remove());

  state.heap.forEach((v) => {
    const val = document.createElement("div");
    val.className = "value";
    val.textContent = v;
    el.appendChild(val);
  });
}

/**********************
 * INSTRUCTION MODE
 **********************/
function executeIRStep() {
  const instr = ir[irPointer];

  ruleQueue = irToRules(instr);

  switch (instr.op) {
    case "LOAD":
      if (!state.registers.includes(instr.target)) {
        state.registers.push(instr.target);
        renderRegisters();
      }
      break;

    case "ADD":
      if (!state.registers.includes("x")) {
        state.registers.push("x");
        renderRegisters();
      }
      break;

    case "STORE":
      state.registers = state.registers.filter((v) => v !== "x");
      renderRegisters();

      if (state.escapeX) {
        state.heap.push("x");
        renderHeap();
      } else {
        state.stack.push("x");
        renderStack();
      }
      break;
  }

  irPointer = (irPointer + 1) % ir.length;
}

function irToRules(instr) {
  switch (instr.op) {
    case "LOAD":
      return [new Rule(RuleType.LOAD, { target: instr.target })];

    case "ADD":
      return [new Rule(RuleType.ADD, { target: "x" })];

    case "STORE":
      return [
        state.escapeX
          ? new Rule(RuleType.ESCAPE, { target: "x" })
          : new Rule(RuleType.STORE, { target: "x" }),
      ];

    default:
      return [];
  }
}

/**********************
 * CACHE EXPERIMENT MODE
 **********************/
function findLineContaining(value, lines) {
  return lines.find(
    (line) => Array.isArray(line.values) && line.values.includes(value)
  );
}

function cacheStep() {
  if (state.cacheIndex >= ARRAY_LENGTH) return;

  const value = state.cacheIndex;

  state.access.index = value;
  state.access.lineIndex = Math.floor(value / CACHE_LINE_SIZE);
  state.access.offset = value % CACHE_LINE_SIZE;

  const inL1 = findLineContaining(value, state.l1);

  if (inL1) {
    state.cacheHits++;
  } else {
    state.cacheMisses++;

    const line = findLineContaining(value, state.ram);
    state.l1 = [line];
    renderL1();
  }

  hitCount.textContent = state.cacheHits;
  missCount.textContent = state.cacheMisses;

  state.cacheIndex += state.stride;

  renderRAM(); // re-render to show pointer
  renderL1();
}

function loadScenario(scenario) {
  state.cacheHits = 0;
  state.cacheMisses = 0;
  state.cacheIndex = 0;
  state.access.index = null;

  // reset struct overlay
  state.structOverlay.active = false;
  state.structOverlay.startIndex = null;
  state.structOverlay.size = null;

  if (scenario.stride !== undefined) {
    state.stride = scenario.stride;
    strideSlider.value = scenario.stride;
    strideValue.textContent = scenario.stride;
  }

  if (scenario.type === "struct") {
    const fieldCount = scenario.structLayout.fields.length;

    state.structOverlay.active = true;
    state.structOverlay.startIndex =
      scenario.startOffset !== undefined ? scenario.startOffset : 0;

    state.structOverlay.size = fieldCount;

    state.structOverlay.paddedSize =
      scenario.paddedSize !== undefined ? scenario.paddedSize : fieldCount;
  }

  if (scenario.type === "layout") {
    state.structOverlay.active = true;
    state.structOverlay.layout = scenario.layout;
    state.structOverlay.accessedField = scenario.accessedField;

    // reset any struct-specific offsets
    state.structOverlay.startIndex = 0;
    state.structOverlay.size = null;
    state.structOverlay.paddedSize = null;
  }

  initRAM();

  hitCount.textContent = 0;
  missCount.textContent = 0;
}

function loadScenarioByKey(key) {
  const scenario = Scenarios[key];
  if (!scenario) return;

  loadScenario(scenario);
  updateScenarioInfo(scenario);
}

function populateScenarioSelect() {
  scenarioSelect.innerHTML = "";

  Object.entries(Scenarios).forEach(([key, scenario]) => {
    const opt = document.createElement("option");
    opt.value = key;
    opt.textContent = scenario.name;
    scenarioSelect.appendChild(opt);
  });
}

function updateScenarioInfo(scenario) {
  scenarioDesc.textContent = scenario.description || "";
  scenarioObserve.textContent = scenario.observe || "";
  scenarioWhy.textContent = scenario.why || "";
}

/**********************
 * BUTTONS
 **********************/
stepBtn.addEventListener("click", () => {
  mode = "instruction";
  executeIRStep();
});

cacheStepBtn.addEventListener("click", () => {
  mode = "cache";
  cacheStep();
});

scenarioSelect.addEventListener("change", () => {
  loadScenarioByKey(scenarioSelect.value);
});

resetScenarioBtn.addEventListener("click", () => {
  const key = scenarioSelect.value;
  if (!key) return;

  loadScenarioByKey(key);
});

populateScenarioSelect();
scenarioSelect.value = "A1_SEQUENTIAL";
loadScenarioByKey("A1_SEQUENTIAL");
