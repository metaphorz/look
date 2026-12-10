// Pluggable lens sets. LAMESH is the flagship lens; additional sets can be added here
// without touching the rest of the app.

export const LENS_SETS = [
  {
    id: 'as',
    name: 'AS',
    subtitle: 'Art (visual & literary) and Science (natural, math, computing, stats & technology)',
    lenses: [
      {
        key: 'A',
        name: 'Art',
        color: '#be185d',
        brief: 'Visual or literary art: light, form, color, metaphor, poetry, story, or aesthetic craft.',
        deepPrompt: 'Explore the Art lens broadly—spanning both the visual arts (composition, light, color, texture, form, architecture, design, art-historical echoes) and the literary arts (imagery, metaphor, poetry, narrative, symbolism, evocative language). Choose whichever artistic angle most vividly illuminates what is right here.',
      },
      {
        key: 'S',
        name: 'Science',
        color: '#0f766e',
        brief: 'Natural sciences, mathematics, computing, statistics, engineering, and technology at work.',
        deepPrompt: 'Explore the Science lens broadly—spanning the natural sciences (physics, chemistry, biology, ecology), the mathematical sciences (geometry, patterns, statistics, probability, algorithms, computing), and engineering or technology. Focus on the sharpest scientific, mathematical, or technological principle visible here.',
      },
    ],
  },
  {
    id: 'lamesh',
    name: 'LAMESH',
    subtitle: 'Language, Art, Mathematics, Engineering, Science, Humanities',
    lenses: [
      {
        key: 'L',
        name: 'Language',
        color: '#b45309',
        brief: 'Etymology, naming, metaphor, typography, signage, or linguistic roots.',
        deepPrompt: 'Explore the Language lens: etymology of what we call this, vivid metaphors or idioms it inspired, any visible lettering/signage, or how naming shapes how humans perceive it.',
      },
      {
        key: 'A',
        name: 'Art',
        color: '#be185d',
        brief: 'Composition, light, color harmony, texture, form, and art-historical echoes.',
        deepPrompt: 'Explore the Art lens: visual composition, interplay of light, color, and texture, form and negative space, and any art movements, artists, or aesthetic traditions this echoes.',
      },
      {
        key: 'M',
        name: 'Mathematics',
        color: '#1d4ed8',
        brief: 'Geometry, symmetry, ratios, fractals, patterns, and quantitative structure.',
        deepPrompt: 'Explore the Mathematics lens: underlying geometry, symmetry groups, ratios or proportions, fractal/recursive growth or tessellations, and hidden mathematical patterns visible here.',
      },
      {
        key: 'E',
        name: 'Engineering',
        color: '#c2410c',
        brief: 'Structure, forces, materials, fabrication, or natural bio-mechanics.',
        deepPrompt: 'Explore the Engineering lens: how this object or organism handles loads, tension, weather, or flow; its materials, joints, fabrication, or evolutionary bio-mechanical design.',
      },
      {
        key: 'S',
        name: 'Science',
        color: '#0f766e',
        brief: 'Biology, physics, chemistry, ecology, optics, or natural processes at work.',
        deepPrompt: 'Explore the Science lens: the biology, chemistry, physics, ecology, or optics actively operating in this scene right now—what is happening beneath the surface.',
      },
      {
        key: 'H',
        name: 'Humanities',
        color: '#6d28d9',
        brief: 'History, culture, human craft, philosophy, memory, and sense of place.',
        deepPrompt: 'Explore the Humanities lens: historical context, cultural meaning, human stories, philosophical reflection, or how people have lived with and shaped something like this over time.',
      },
    ],
  },
];

// Additional lens sets kept ready to re-enable by moving them back into LENS_SETS.
export const ARCHIVED_LENS_SETS = [
  {
    id: 'naturalist',
    name: 'Naturalist',
    subtitle: 'Species, Ecology, Adaptation, Season',
    lenses: [
      {
        key: 'I',
        name: 'Identity',
        color: '#173f30',
        brief: 'What species, material, or phenomenon this is and the key visual clues.',
        deepPrompt: 'Identify the main subject with field-guide clarity: common and scientific name if living, distinguishing visual clues visible in the frame, and close lookalikes.',
      },
      {
        key: 'E',
        name: 'Ecology',
        color: '#0f766e',
        brief: 'Relationships with nearby organisms, soil, water, light, and pollinators.',
        deepPrompt: 'Explore the ecological web around this subject: what depends on it, what it depends on, and how it shapes the surrounding micro-habitat.',
      },
      {
        key: 'A',
        name: 'Adaptation',
        color: '#b45309',
        brief: 'How its form or behavior solves survival challenges in this environment.',
        deepPrompt: 'Explain the adaptations visible here: how its shape, surface, chemistry, or structure solves challenges like sun, salt, wind, gravity, or predators.',
      },
      {
        key: 'T',
        name: 'Time & Season',
        color: '#6d28d9',
        brief: 'Life cycle stage, seasonal cues, growth history, and what changes next.',
        deepPrompt: 'Read the clues of time in this scene: age, seasonal phase, wear or growth patterns, and what this same view might look like months or decades from now.',
      },
    ],
  },
  {
    id: 'atelier',
    name: 'Atelier',
    subtitle: 'Light, Form, Texture, Craft',
    lenses: [
      {
        key: 'L',
        name: 'Light',
        color: '#b45309',
        brief: 'Direction, color temperature, shadow edges, and luminous accents.',
        deepPrompt: 'Analyze the light in this frame like a painter or cinematographer: light quality, shadow structure, reflected color, and how it creates mood and depth.',
      },
      {
        key: 'F',
        name: 'Form',
        color: '#1d4ed8',
        brief: 'Silhouette, rhythm, leading lines, balance, and negative space.',
        deepPrompt: 'Analyze the form and composition: mass, silhouette, visual rhythm, focal hierarchy, and how the eye travels across the frame.',
      },
      {
        key: 'T',
        name: 'Texture',
        color: '#0f766e',
        brief: 'Surface grain, patina, contrast between smooth and rough.',
        deepPrompt: 'Examine the tactile surfaces and patina: how material grain, weathering, and micro-contrast invite touch and tell a material story.',
      },
      {
        key: 'C',
        name: 'Craft',
        color: '#be185d',
        brief: 'Design intent, human or natural making, and creative prompts to sketch or photograph.',
        deepPrompt: 'Reflect on the craft and making behind this scene, and suggest one concrete creative exercise—a sketch, photograph, or short poem—inspired by what is right here.',
      },
    ],
  },
];

export const DEFAULT_LENS_SET_ID = 'as';

export function isActiveLensSet(id) {
  return LENS_SETS.some((set) => set.id === id);
}

export function getLensSet(id) {
  return (
    LENS_SETS.find((set) => set.id === id)
    || ARCHIVED_LENS_SETS.find((set) => set.id === id)
    || LENS_SETS[0]
  );
}

export function getLens(setId, key) {
  const set = getLensSet(setId);
  return set.lenses.find((lens) => lens.key === key) || set.lenses[0];
}
