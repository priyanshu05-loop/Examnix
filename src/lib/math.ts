import katex from "katex";

export const SYMBOL_NAMES: Record<string, string> = {
  // =========================
  // GREEK LETTERS
  // =========================
  Alpha: "\\Alpha",
  alpha: "\\alpha",
  Beta: "\\Beta",
  beta: "\\beta",
  Gamma: "\\Gamma",
  gamma: "\\gamma",
  Delta: "\\Delta",
  delta: "\\delta",
  Epsilon: "\\Epsilon",
  epsilon: "\\epsilon",
  varepsilon: "\\varepsilon",
  Zeta: "\\Zeta",
  zeta: "\\zeta",
  Eta: "\\Eta",
  eta: "\\eta",
  Theta: "\\Theta",
  theta: "\\theta",
  vartheta: "\\vartheta",
  Iota: "\\Iota",
  iota: "\\iota",
  Kappa: "\\Kappa",
  kappa: "\\kappa",
  Lambda: "\\Lambda",
  lambda: "\\lambda",
  Mu: "\\Mu",
  mu: "\\mu",
  Nu: "\\Nu",
  nu: "\\nu",
  Xi: "\\Xi",
  xi: "\\xi",
  Pi: "\\Pi",
  pi: "\\pi",
  varpi: "\\varpi",
  Rho: "\\Rho",
  rho: "\\rho",
  varrho: "\\varrho",
  Sigma: "\\Sigma",
  sigma: "\\sigma",
  varsigma: "\\varsigma",
  Tau: "\\Tau",
  tau: "\\tau",
  Upsilon: "\\Upsilon",
  upsilon: "\\upsilon",
  Phi: "\\Phi",
  phi: "\\phi",
  varphi: "\\varphi",
  Chi: "\\Chi",
  chi: "\\chi",
  Psi: "\\Psi",
  psi: "\\psi",
  Omega: "\\Omega",
  omega: "\\omega",

  // =========================
  // BASIC MATHEMATICS
  // =========================
  Plus: "+",
  Minus: "-",
  PlusMinus: "\\pm",
  MinusPlus: "\\mp",
  Multiply: "\\times",
  DotMultiply: "\\cdot",
  Division: "\\div",
  Equals: "=",
  NotEqual: "\\neq",
  ApproxEqual: "\\approx",
  Equivalent: "\\equiv",
  Proportional: "\\propto",
  LessThan: "<",
  GreaterThan: ">",
  LessEqual: "\\leq",
  GreaterEqual: "\\geq",
  MuchLess: "\\ll",
  MuchGreater: "\\gg",
  Infinity: "\\infty",
  Percent: "\\%",
  Degree: "^{\\circ}",
  Factorial: "!",
  SquareRoot: "\\sqrt{}",
  CubeRoot: "\\sqrt[3]{}",
  NthRoot: "\\sqrt[n]{}",
  Subscript: "_{}",
  AbsoluteValue: "|x|",
  Norm: "\\|x\\|",
  Floor: "\\lfloor x \\rfloor",
  Ceiling: "\\lceil x \\rceil",
  Modulo: "\\bmod",
  EmptySet: "\\emptyset",
  CartesianProduct: "\\times",
  VerticalBar: "|",
  DoubleVerticalBar: "\\|",
  Tilde: "\\sim",
  Similar: "\\sim",
  Congruent: "\\cong",
  Identical: "\\equiv",
  Therefore: "\\therefore",
  Because: "\\because",
  QED: "\\square",

  // =========================
  // SET THEORY & LOGIC
  // =========================
  NaturalNumbers: "\\mathbb{N}",
  Integers: "\\mathbb{Z}",
  RationalNumbers: "\\mathbb{Q}",
  RealNumbers: "\\mathbb{R}",
  ComplexNumbers: "\\mathbb{C}",
  WholeNumbers: "\\mathbb{W}",
  ElementOf: "\\in",
  NotElementOf: "\\notin",
  Subset: "\\subset",
  ProperSubset: "\\subsetneq",
  SubsetEqual: "\\subseteq",
  Superset: "\\supset",
  SupersetEqual: "\\supseteq",
  Union: "\\cup",
  Intersection: "\\cap",
  DisjointUnion: "\\uplus",
  SetDifference: "\\setminus",
  LogicalAnd: "\\land",
  LogicalOr: "\\lor",
  LogicalNot: "\\neg",
  Implies: "\\implies",
  IfAndOnlyIf: "\\iff",
  ForAll: "\\forall",
  Exists: "\\exists",
  NotExists: "\\nexists",
  UniqueExists: "\\exists!",
  EmptySetSymbol: "\\varnothing",

  // =========================
  // ALGEBRA & MATRICES
  // =========================
  Fraction: "\\frac{}{}",
  Binomial: "\\binom{}{}",
  Vector: "\\vec{}",
  VectorBold: "\\mathbf{}",
  Matrix: "\\begin{bmatrix}a&b\\\\c&d\\end{bmatrix}",
  Determinant: "\\begin{vmatrix}a&b\\\\c&d\\end{vmatrix}",
  Transpose: "A^T",
  InverseMatrix: "A^{-1}",
  IdentityMatrix: "I",
  Eigenvalue: "\\lambda",
  Eigenvector: "\\vec{v}",
  DotProduct: "\\vec{a}\\cdot\\vec{b}",
  CrossProduct: "\\vec{a}\\times\\vec{b}",
  Magnitude: "|\\vec{v}|",
  Trace: "\\operatorname{tr}",
  RealPart: "\\Re",
  ImaginaryPart: "\\Im",

  // =========================
  // CALCULUS
  // =========================
  Derivative: "\\frac{dy}{dx}",
  DerivativePrime: "f'(x)",
  SecondDerivative: "\\frac{d^2y}{dx^2}",
  PartialDerivative: "\\frac{\\partial f}{\\partial x}",
  SecondPartial: "\\frac{\\partial^2 f}{\\partial x^2}",
  Partial: "\\partial",
  Differential: "\\mathrm{d}",
  Integral: "\\int",
  DefiniteIntegral: "\\int_a^b",
  DoubleIntegral: "\\iint",
  TripleIntegral: "\\iiint",
  ContourIntegral: "\\oint",
  Summation: "\\sum",
  Product: "\\prod",
  Limit: "\\lim",
  LimitInfinity: "\\lim_{x\\to\\infty}",
  TendsTo: "\\to",
  Gradient: "\\nabla",
  Divergence: "\\nabla\\cdot",
  Curl: "\\nabla\\times",
  Laplacian: "\\nabla^2",
  DeltaFunction: "\\delta(x)",
  IntegralInfinity: "\\int_{-\\infty}^{\\infty}",

  // =========================
  // GEOMETRY & TRIGONOMETRY
  // =========================
  Angle: "\\angle",
  MeasuredAngle: "\\measuredangle",
  Perpendicular: "\\perp",
  Parallel: "\\parallel",
  Triangle: "\\triangle",
  Square: "\\square",
  Circle: "\\bigcirc",
  Arc: "\\widehat{AB}",
  Line: "\\overleftrightarrow{AB}",
  Ray: "\\overrightarrow{AB}",
  LineSegment: "\\overline{AB}",
  Sine: "\\sin",
  Cosine: "\\cos",
  Tangent: "\\tan",
  Cotangent: "\\cot",
  Secant: "\\sec",
  Cosecant: "\\csc",
  InverseSine: "\\sin^{-1}",
  InverseCosine: "\\cos^{-1}",
  InverseTangent: "\\tan^{-1}",
  Logarithm: "\\log",
  NaturalLog: "\\ln",
  Exponential: "\\exp",

  // =========================
  // STATISTICS & PROBABILITY
  // =========================
  Mean: "\\bar{x}",
  Average: "\\overline{x}",
  Variance: "\\sigma^2",
  StandardDeviation: "\\sigma",
  Probability: "P(A)",
  ConditionalProbability: "P(A\\mid B)",
  ExpectedValue: "\\mathbb{E}[X]",
  SampleSpace: "\\Omega",
  Correlation: "\\rho",
  Permutation: "{}^{n}P_{r}",
  Combination: "{}^{n}C_{r}",
  BinomialCoefficient: "\\binom{n}{r}",
  NormalDistribution: "N(\\mu,\\sigma^2)",

  // =========================
  // PHYSICS - MECHANICS
  // =========================
  Displacement: "\\vec{s}",
  Position: "\\vec{r}",
  Distance: "d",
  Time: "t",
  TimeInterval: "\\Delta t",
  Velocity: "\\vec{v}",
  InitialVelocity: "u",
  FinalVelocity: "v",
  AverageVelocity: "\\bar{v}",
  Acceleration: "\\vec{a}",
  Gravity: "g",
  GravitationalAcceleration: "g",
  Mass: "m",
  Weight: "W",
  Force: "\\vec{F}",
  NetForce: "\\sum \\vec{F}",
  Momentum: "\\vec{p}",
  Impulse: "\\vec{J}",
  Friction: "f",
  FrictionCoefficient: "\\mu",
  NormalForce: "N",
  Tension: "T",
  SpringConstant: "k",
  Torque: "\\tau",
  AngularDisplacement: "\\theta",
  AngularVelocity: "\\omega",
  AngularAcceleration: "\\alpha",
  AngularMomentum: "\\vec{L}",
  MomentOfInertia: "I",
  KineticEnergy: "K",
  PotentialEnergy: "U",
  MechanicalEnergy: "E",
  Work: "W",
  Power: "P",
  Efficiency: "\\eta",
  Pressure: "p",
  Density: "\\rho",
  CentripetalForce: "F_c",
  CentripetalAcceleration: "a_c",

  // =========================
  // PHYSICS - GRAVITATION
  // =========================
  GravitationalConstant: "G",
  GravitationalForce: "F_g",
  GravitationalField: "g",
  GravitationalPotential: "\\phi",
  OrbitalRadius: "r",
  EarthMass: "M_E",
  PlanetMass: "M",
  EscapeVelocity: "v_e",
  OrbitalVelocity: "v_o",
  OrbitalPeriod: "T",
  RadiusVector: "\\vec{r}",

  // =========================
  // PHYSICS - ELECTRICITY
  // =========================
  ElectricCharge: "q",
  Charge: "Q",
  ElementaryCharge: "e",
  Current: "I",
  CurrentDensity: "\\vec{J}",
  Voltage: "V",
  PotentialDifference: "\\Delta V",
  EMF: "\\mathcal{E}",
  Resistance: "R",
  Resistivity: "\\rho",
  Conductivity: "\\sigma",
  Conductance: "G",
  Capacitance: "C",
  ElectricField: "\\vec{E}",
  ElectricForce: "\\vec{F}_e",
  CoulombConstant: "k_e",
  Permittivity: "\\varepsilon",
  VacuumPermittivity: "\\varepsilon_0",
  ElectricPotential: "V",
  ElectricPotentialEnergy: "U",
  ElectricFlux: "\\Phi_E",
  DriftVelocity: "v_d",
  ElectronMobility: "\\mu",
  TimeConstant: "\\tau",

  // =========================
  // PHYSICS - MAGNETISM
  // =========================
  MagneticField: "\\vec{B}",
  MagneticFieldStrength: "H",
  MagneticFlux: "\\Phi_B",
  MagneticForce: "\\vec{F}_B",
  LorentzForce: "\\vec{F}",
  MagneticMoment: "\\vec{\\mu}",
  Permeability: "\\mu",
  VacuumPermeability: "\\mu_0",
  MagneticSusceptibility: "\\chi",
  InducedEMF: "\\mathcal{E}",
  Inductance: "L",
  SelfInductance: "L",
  MutualInductance: "M",

  // =========================
  // PHYSICS - WAVES & OSCILLATIONS
  // =========================
  Wavelength: "\\lambda",
  Frequency: "f",
  AngularFrequency: "\\omega",
  Period: "T",
  WaveVelocity: "v",
  WaveNumber: "k",
  Amplitude: "A",
  Phase: "\\phi",
  PhaseDifference: "\\Delta\\phi",
  Intensity: "I",
  SoundIntensity: "I",
  SoundLevel: "\\beta",
  Decibel: "\\mathrm{dB}",
  BeatFrequency: "f_b",
  Resonance: "f_0",
  NaturalFrequency: "f_n",
  SHMDisplacement: "x",
  SHMAmplitude: "A",
  SHMPhase: "\\omega t + \\phi",
  RestoringForce: "F=-kx",
  SpeedOfSound: "v_s",

  // =========================
  // PHYSICS - OPTICS
  // =========================
  FocalLength: "f",
  ObjectDistance: "u",
  ImageDistance: "v",
  RadiusOfCurvature: "R",
  RefractiveIndex: "n",
  RefractiveIndex1: "n_1",
  RefractiveIndex2: "n_2",
  AngleOfIncidence: "i",
  AngleOfReflection: "r",
  AngleOfRefraction: "\\theta",
  CriticalAngle: "\\theta_c",
  LensPower: "P",
  Magnification: "m",
  OpticalPath: "n\\ell",
  PrismAngle: "A",
  DeviationAngle: "\\delta",
  Polarisation: "\\theta",

  // =========================
  // PHYSICS - THERMODYNAMICS
  // =========================
  Temperature: "T",
  Celsius: "T_{^\\circ C}",
  Kelvin: "T_K",
  Heat: "Q",
  HeatCapacity: "C",
  SpecificHeat: "c",
  LatentHeat: "L",
  ThermalConductivity: "k",
  ExpansionCoefficient: "\\alpha",
  LinearExpansion: "\\Delta L",
  VolumeExpansion: "\\beta",
  Volume: "V",
  InternalEnergy: "U",
  Entropy: "S",
  Enthalpy: "H",
  GasConstant: "R",
  BoltzmannConstant: "k_B",
  NumberOfMoles: "n",
  AdiabaticIndex: "\\gamma",

  // =========================
  // PHYSICS - MODERN & NUCLEAR
  // =========================
  PlanckConstant: "h",
  ReducedPlanckConstant: "\\hbar",
  PhotonEnergy: "E",
  WorkFunction: "\\phi",
  ThresholdFrequency: "\\nu_0",
  StoppingPotential: "V_0",
  DeBroglieWavelength: "\\lambda",
  MassEnergy: "E=mc^2",
  RestMass: "m_0",
  RelativisticMass: "m",
  LorentzFactor: "\\gamma",
  TimeDilation: "\\Delta t",
  LengthContraction: "L",
  AtomicNumber: "Z",
  MassNumber: "A",
  NeutronNumber: "N",
  NuclearRadius: "R",
  BindingEnergy: "B.E.",
  RadioactiveDecay: "N",
  DecayConstant: "\\lambda",
  HalfLife: "T_{1/2}",
  Activity: "A",
  AlphaParticle: "\\alpha",
  BetaParticle: "\\beta",
  GammaRay: "\\gamma",
  Neutrino: "\\nu",
  Antineutrino: "\\bar{\\nu}",

  // =========================
  // CHEMISTRY - REACTIONS
  // =========================
  ReactionArrow: "\\rightarrow",
  ReversibleReaction: "\\rightleftharpoons",
  EquilibriumArrow: "\\rightleftharpoons",
  ForwardReaction: "\\rightarrow",
  BackwardReaction: "\\leftarrow",
  DoubleArrow: "\\leftrightarrow",
  Yields: "\\longrightarrow",
  Precipitate: "\\downarrow",
  GasReleased: "\\uparrow",
  HeatSymbol: "\\Delta",
  Catalyst: "\\mathrm{cat.}",
  Sunlight: "h\\nu",
  Aqueous: "(aq)",
  Solid: "(s)",
  Liquid: "(l)",
  Gas: "(g)",
  EquilibriumConstant: "K",
  Kc: "K_c",
  Kp: "K_p",

  // =========================
  // CHEMISTRY - IONS & OXIDATION
  // =========================
  PositiveCharge: "^{+}",
  NegativeCharge: "^{-}",
  DoublePositive: "^{2+}",
  DoubleNegative: "^{2-}",
  TriplePositive: "^{3+}",
  TripleNegative: "^{3-}",
  IonicCharge: "^{n+}",
  OxidationState: "^{+n}",
  OxidationNumber: "\\mathrm{ON}",
  Electron: "e^-",
  Proton: "p^+",
  Neutron: "n^0",
  Cation: "M^{+}",
  Anion: "X^{-}",
  Radical: "\\cdot",
  UnpairedElectron: "\\cdot",

  // =========================
  // CHEMISTRY - QUANTITIES
  // =========================
  AmountOfSubstance: "n",
  MolarMass: "M",
  MolecularMass: "M_r",
  AtomicMass: "A_r",
  RelativeMolecularMass: "M_r",
  RelativeAtomicMass: "A_r",
  NumberOfParticles: "N",
  AvogadroConstant: "N_A",
  Concentration: "c",
  Molarity: "C",
  Molality: "m",
  MoleFraction: "x",
  Dilution: "C_1V_1=C_2V_2",
  PPM: "\\mathrm{ppm}",
  PPB: "\\mathrm{ppb}",
  MassPercent: "\\%",
  VolumePercent: "\\%\\,(v/v)",
  MolePercent: "\\mathrm{mol\\%}",

  // =========================
  // CHEMISTRY - ACIDS & BASES
  // =========================
  PH: "\\mathrm{pH}",
  POH: "\\mathrm{pOH}",
  HydrogenIon: "H^+",
  HydroniumIon: "H_3O^+",
  HydroxideIon: "OH^-",
  AcidConstant: "K_a",
  BaseConstant: "K_b",
  IonizationConstant: "K_i",
  WaterIonProduct: "K_w",
  PKa: "pK_a",
  PKb: "pK_b",
  Buffer: "\\mathrm{Buffer}",
  ConjugateAcid: "HA",
  ConjugateBase: "A^-",
  Neutralization: "H^+ + OH^- \\rightarrow H_2O",

  // =========================
  // CHEMISTRY - THERMODYNAMICS
  // =========================
  EnthalpyChange: "\\Delta H",
  EntropyChange: "\\Delta S",
  GibbsEnergy: "G",
  GibbsEnergyChange: "\\Delta G",
  ActivationEnergy: "E_a",
  BondEnergy: "D",
  Calorimetry: "q=mc\\Delta T",
  StandardEnthalpy: "\\Delta H^\\circ",
  StandardEntropy: "S^\\circ",
  StandardGibbsEnergy: "\\Delta G^\\circ",
  Exothermic: "\\Delta H<0",
  Endothermic: "\\Delta H>0",

  // =========================
  // CHEMISTRY - KINETICS
  // =========================
  ReactionRate: "r",
  RateOfReaction: "\\frac{\\Delta c}{\\Delta t}",
  RateConstant: "k",
  ReactionOrder: "n",
  ZeroOrder: "k",
  FirstOrder: "k[A]",
  SecondOrder: "k[A]^2",
  FrequencyFactor: "A",
  ArrheniusEquation: "k=Ae^{-E_a/(RT)}",
  InitialConcentration: "[A]_0",
  FinalConcentration: "[A]",

  // =========================
  // CHEMISTRY - ELECTROCHEMISTRY
  // =========================
  ElectrodePotential: "E",
  StandardElectrodePotential: "E^\\circ",
  CellPotential: "E_{cell}",
  StandardCellPotential: "E^\\circ_{cell}",
  NernstEquation: "E=E^\\circ-\\frac{RT}{nF}\\ln Q",
  CellReactionQuotient: "Q",

  // =========================
  // CHEMISTRY - ORGANIC GROUPS
  // =========================
  SingleBond: "-",
  DoubleBond: "=",
  TripleBond: "\\equiv",
  AromaticBond: "\\text{aromatic}",
  WedgeBond: "\\text{solid wedge}",
  DashBond: "\\text{hashed wedge}",
  AlkylGroup: "\\mathrm{R}",
  ArylGroup: "\\mathrm{Ar}",
  Methyl: "\\mathrm{CH_3}",
  Ethyl: "\\mathrm{C_2H_5}",
  Propyl: "\\mathrm{C_3H_7}",
  Phenyl: "\\mathrm{C_6H_5}",
  Benzene: "\\mathrm{C_6H_6}",
  Hydroxyl: "\\mathrm{-OH}",
  Aldehyde: "\\mathrm{-CHO}",
  Ketone: "\\mathrm{>C=O}",
  Carboxyl: "\\mathrm{-COOH}",
  Ester: "\\mathrm{-COOR}",
  Ether: "\\mathrm{-O-}",
  Amino: "\\mathrm{-NH_2}",
  Amide: "\\mathrm{-CONH_2}",
  Nitro: "\\mathrm{-NO_2}",
  Nitrile: "\\mathrm{-CN}",
  Halogen: "\\mathrm{-X}",
  Alcohol: "\\mathrm{-OH}",

  // =========================
  // COMMON CHEMICAL FORMULAS
  // =========================
  Water: "\\mathrm{H_2O}",
  CarbonDioxide: "\\mathrm{CO_2}",
  Oxygen: "\\mathrm{O_2}",
  Hydrogen: "\\mathrm{H_2}",
  Nitrogen: "\\mathrm{N_2}",
  Ammonia: "\\mathrm{NH_3}",
  Methane: "\\mathrm{CH_4}",
  Glucose: "\\mathrm{C_6H_{12}O_6}",
  SulfuricAcid: "\\mathrm{H_2SO_4}",
  HydrochloricAcid: "\\mathrm{HCl}",
  NitricAcid: "\\mathrm{HNO_3}",
  SodiumHydroxide: "\\mathrm{NaOH}",
  SodiumChloride: "\\mathrm{NaCl}",
  CalciumCarbonate: "\\mathrm{CaCO_3}",
  PotassiumPermanganate: "\\mathrm{KMnO_4}",
  HydrogenPeroxide: "\\mathrm{H_2O_2}",

  // =========================
  // SI BASE & DERIVED UNITS
  // =========================
  Meter: "\\mathrm{m}",
  Kilogram: "\\mathrm{kg}",
  Second: "\\mathrm{s}",
  Ampere: "\\mathrm{A}",
  KelvinUnit: "\\mathrm{K}",
  MoleUnit: "\\mathrm{mol}",
  Candela: "\\mathrm{cd}",
  Newton: "\\mathrm{N}",
  Joule: "\\mathrm{J}",
  Watt: "\\mathrm{W}",
  Pascal: "\\mathrm{Pa}",
  Coulomb: "\\mathrm{C}",
  Volt: "\\mathrm{V}",
  Ohm: "\\Omega",
  Farad: "\\mathrm{F}",
  Tesla: "\\mathrm{T}",
  Weber: "\\mathrm{Wb}",
  Henry: "\\mathrm{H}",
  Hertz: "\\mathrm{Hz}",
  Lumen: "\\mathrm{lm}",
  Lux: "\\mathrm{lx}",
  Liter: "\\mathrm{L}",
  Milliliter: "\\mathrm{mL}",
  Gram: "\\mathrm{g}",
  Milligram: "\\mathrm{mg}",
  Kilometer: "\\mathrm{km}",
  Centimeter: "\\mathrm{cm}",
  Millimeter: "\\mathrm{mm}",
  Nanometer: "\\mathrm{nm}",
  Angstrom: "\\mathrm{\\mathring{A}}",
  ElectronVolt: "\\mathrm{eV}",
  Calorie: "\\mathrm{cal}",
  Atmosphere: "\\mathrm{atm}",
  Bar: "\\mathrm{bar}",
  Torr: "\\mathrm{Torr}",
  RPM: "\\mathrm{rpm}",

  // =========================
  // SI PREFIXES
  // =========================
  Quetta: "\\mathrm{Q}",
  Ronna: "\\mathrm{R}",
  Yotta: "\\mathrm{Y}",
  Zetta: "\\mathrm{Z}",
  Exa: "\\mathrm{E}",
  Peta: "\\mathrm{P}",
  Tera: "\\mathrm{T}",
  Giga: "\\mathrm{G}",
  Mega: "\\mathrm{M}",
  Kilo: "\\mathrm{k}",
  Hecto: "\\mathrm{h}",
  Deca: "\\mathrm{da}",
  Deci: "\\mathrm{d}",
  Centi: "\\mathrm{c}",
  Milli: "\\mathrm{m}",
  Micro: "\\mu",
  Nano: "\\mathrm{n}",
  Pico: "\\mathrm{p}",
  Femto: "\\mathrm{f}",
  Atto: "\\mathrm{a}",
  Zepto: "\\mathrm{z}",
  Yocto: "\\mathrm{y}",
};

/**
 * Repair plain/scientific symbol names commonly emitted by AI tutors.
 * Valid LaTeX commands and text inside \text{...} are left unchanged.
 */
export function normalizeMathNotation(input: string): string {
  const normalizeSegment = (tex: string) => {
    let out = tex;

    out = out
      .replace(/√\s*\(([^()]*)\)/g, "\\sqrt{$1}")
      .replace(/√\s*([A-Za-z0-9]+)/g, "\\sqrt{$1}")
      .replace(/×/g, "\\times ")
      .replace(/÷/g, "\\div ")
      .replace(/≤/g, "\\leq ")
      .replace(/≥/g, "\\geq ")
      .replace(/≠/g, "\\neq ")
      .replace(/≈/g, "\\approx ")
      .replace(/⇒/g, "\\Rightarrow ")
      .replace(/→/g, "\\to ")
      .replace(/[−–]/g, "-");

    out = out.replace(/(?<!\\)DeltaT\b/g, "\\Delta T");
    out = out.replace(/(?<!\\)\bdeg(?:rees)?\s*C\b/g, "\\,^{\\circ}\\mathrm{C}");

    for (const [name, latex] of Object.entries(SYMBOL_NAMES)) {
      const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      out = out.replace(new RegExp(`(?<!\\\\)\\b${escapedName}\\b`, "g"), latex);
    }

    // Convert compact formula notation such as H2SO4 or CaCO3.
    out = out.replace(/([A-Z][a-z]?)(\d+)/g, (_match, element: string, count: string) =>
      `${element}_{${count}}`,
    );

    return out;
  };

  let out = input;
  out = out.replace(/\$\$([\s\S]*?)\$\$|\\\[([\s\S]*?)\\\]|\\\(([\s\S]*?)\\\)|\$([^$\n]+?)\$/g, (match, displayBlock, bracketBlock, inlineParen, inlineDollar) => {
    const tex = displayBlock ?? bracketBlock ?? inlineParen ?? inlineDollar;
    if (tex == null) return match;
    const delimiter = displayBlock != null ? "$$" : bracketBlock != null ? "\\[" : inlineParen != null ? "\\(" : "$";
    const closing = displayBlock != null ? "$$" : bracketBlock != null ? "\\]" : inlineParen != null ? "\\)" : "$";
    return `${delimiter}${normalizeSegment(tex)}${closing}`;
  });

  // Keep compact notations repairable even if a model omits math delimiters.
  out = out.replace(/(?<!\\)DeltaT\b/g, "\\Delta T");
  out = out.replace(/(?<!\\)\bdeg(?:rees)?\s*C\b/g, "\\,^{\\circ}\\mathrm{C}");

  return out;
}

export function decodeMathEntities(input: string): string {
  return input
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&")
    .replace(/&nbsp;/gi, " ")
    .replace(/&#39;/gi, "'")
    .replace(/&quot;/gi, '"');
}

// HTML-escape plain text segments — math goes through KaTeX (safe output)
const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string,
  );

/**
 * Render a question/solution string to safe HTML.
 * Supports $...$, \(...\) inline and $$...$$, \[...\] display math.
 * Unknown LaTeX renders verbatim (throwOnError:false), never throws.
 */
export function renderMath(src: string): string {
  src = decodeMathEntities(src);
  if (!src || src.indexOf("$") === -1 && src.indexOf("\\") === -1) return esc(src);
  const hasDelimitedMath = /\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|\$[^$\n]+?\$/.test(src);
  if (!hasDelimitedMath) {
    const bareMath = /\\(?:frac|dfrac|tfrac|sqrt|sum|prod|int|iint|iiint|oint|lim|sin|cos|tan|cot|sec|csc|arcsin|arccos|arctan|log|ln|exp|pi|theta|alpha|beta|gamma|delta|epsilon|varepsilon|lambda|mu|sigma|phi|varphi|omega|Delta|Gamma|cdot|times|div|pm|mp|leq?|geq?|neq|approx|equiv|infty|partial|nabla|left|right|mathrm|mathbf|mathbb|operatorname|overline|underline|vec|hat|bar|tilde|binom|text|begin|end)\b/.exec(src);
    if (bareMath) {
      const start = bareMath.index > 0 && /[-+]/.test(src[bareMath.index - 1])
        ? bareMath.index - 1
        : bareMath.index;
      try {
        return esc(src.slice(0, start)) + katex.renderToString(normalizeMathNotation(src.slice(start)), {
          displayMode: false,
          throwOnError: false,
          strict: false,
          output: "html",
        });
      } catch {
        return esc(src);
      }
    }
  }
  const re = /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|\$([^$\n]+?)\$/g;
  let out = "";
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    out += esc(src.slice(last, m.index));
    const tex = (m[1] ?? m[2] ?? m[3] ?? m[4] ?? "").trim();
    const display = m[1] != null || m[2] != null;
    try {
      out += katex.renderToString(normalizeMathNotation(tex), {
        displayMode: display,
        throwOnError: false,
        strict: false,
        output: "html",
      });
    } catch {
      out += esc(m[0]);
    }
    last = m.index + m[0].length;
  }
  out += esc(src.slice(last));
  return out;
}
