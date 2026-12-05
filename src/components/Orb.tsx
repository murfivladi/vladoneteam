export function Orb({ color, size = 32, active = false }: { color: string; size?: number; active?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={"orb" + (active ? " thinking" : "")}
      style={{
        width: size,
        height: size,
        background: `radial-gradient(circle at 35% 35%, #fff 0%, ${color} 55%, color-mix(in srgb, ${color} 40%, #000) 100%)`,
        boxShadow: `0 0 ${Math.round(size / 2)}px color-mix(in srgb, ${color} 70%, transparent)`,
        ["--orb" as string]: color,
      }}
    />
  );
}
