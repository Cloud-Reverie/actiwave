/** Approved vector assets are the only brand source. */
export function BrandLogo({
  size = 28,
  variant = "light",
  wordmark = false,
}: {
  size?: number;
  variant?: "light" | "dark";
  wordmark?: boolean;
}) {
  const asset = wordmark
    ? `brand-horizontal${variant === "dark" ? "-dark" : ""}`
    : size <= 24
      ? "mark-micro"
      : variant === "dark"
        ? "mark-on-dark"
        : "mark";
  return (
    <img
      className={wordmark ? "brand-lockup" : "brand-mark"}
      src={`/brand/${asset}.svg`}
      width={wordmark ? 156 : size}
      height={wordmark ? 51 : size}
      alt="ActiWave · 凌波"
      style={wordmark ? undefined : { width: size, height: size, flex: "none" }}
    />
  );
}
