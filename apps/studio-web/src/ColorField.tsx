/** The names Rust knows, with the values of `site.css`. */
const COLORS: Record<string, string> = {
  teal: "light-dark(#0b655f, #6accc0)",
  blue: "light-dark(#1f56b8, #8db8ff)",
  green: "light-dark(#256b2c, #86cf8b)",
  purple: "light-dark(#6a3bb5, #c2a5ff)",
  red: "light-dark(#a82b2b, #ff9f98)",
  orange: "light-dark(#8f4308, #f5b072)",
  pink: "light-dark(#a32a6e, #ff9dcb)",
  gray: "light-dark(#4b5560, #b6bfc8)",
};

interface Props {
  legend: string;
  value: string | null;
  onChange: (color: string | null) => void;
  /** Label of a choice for no color of its own. */
  none?: string;
}

export function ColorField({ legend, value, onChange, none }: Props) {
  return (
    <fieldset className="colors">
      <legend>{legend}</legend>
      {none && (
        <label>
          <input type="radio" name={legend} checked={value === null} onChange={() => onChange(null)} />
          {none}
        </label>
      )}
      {Object.entries(COLORS).map(([name, color]) => (
        <label key={name} title={name} className="swatch" style={{ color }}>
          <input
            type="radio"
            name={legend}
            aria-label={name}
            checked={value === name}
            onChange={() => onChange(name)}
          />
        </label>
      ))}
    </fieldset>
  );
}
