/**
 * 品牌标识:浪形 logo 内联 SVG(public/icon.svg 的可着色版本)。
 * variant="dark"(默认)= 深水砖:深渊底 + 浪青浪身 + 月金月牙,站内深色界面用(ADR-037);
 * variant="light" = 原浅天青砖,仅 favicon/app icon 等浅色场景保留(public/icon.svg 原文件不动)。
 */
export function BrandLogo({
  size = 22,
  variant = "dark",
}: {
  size?: number;
  variant?: "light" | "dark";
}) {
  const dark = variant === "dark";
  const bg0 = dark ? "#101d33" : "#7DD8EA";
  const bg1 = dark ? "#0d1523" : "#4FC3DE";
  const wave0 = dark ? "#22d3ee" : "#2E8FA8";
  const wave1 = dark ? "#2ea8ff" : "#1F8FD6";
  const moon = dark ? "#f0d98c" : "#F5E9A8";
  const sea = dark ? "#0e7490" : "#2196D9";
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 512 512"
      role="img"
      aria-label="凌波 ActiWave logo"
      style={{ flex: "none" }}
    >
      <defs>
        <linearGradient id={`bl-bg-${variant}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={bg0} />
          <stop offset="1" stopColor={bg1} />
        </linearGradient>
        <linearGradient id={`bl-wave-${variant}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={wave0} />
          <stop offset="1" stopColor={wave1} />
        </linearGradient>
        <mask id={`bl-eye-${variant}`}>
          <rect width="512" height="512" fill="white" />
          <circle cx="290" cy="228" r="64" fill="black" />
          <circle cx="282" cy="222" r="40" fill="white" />
        </mask>
      </defs>
      <rect
        x="16"
        y="16"
        width="480"
        height="480"
        rx="86"
        fill={`url(#bl-bg-${variant})`}
        stroke={dark ? "#22304a" : "none"}
        strokeWidth={dark ? 8 : 0}
      />
      <path
        d="M 396 92 A 64 64 0 1 0 446 200 A 52 52 0 1 1 396 92 Z"
        fill={moon}
      />
      <path
        d="M 16 428 Q 120 416 220 428 T 420 424 T 496 426 L 496 496 L 16 496 Z"
        fill={sea}
      />
      <g mask={`url(#bl-eye-${variant})`}>
        <path
          d="M 96 300 C 96 176 176 100 288 100 C 384 100 448 164 452 252 C 454 300 436 336 400 356 C 380 366 356 370 330 368 L 180 368 C 128 368 96 340 96 300 Z"
          fill={`url(#bl-wave-${variant})`}
        />
        <path
          d="M 110 246 C 122 172 190 116 286 116 C 366 116 428 166 446 232 C 448 244 448 254 446 262 C 440 246 430 236 418 232 C 421 218 416 204 406 197 C 407 184 399 172 387 169 C 385 156 373 148 361 151 C 355 139 340 136 330 143 C 322 133 306 133 298 142 C 288 135 274 138 268 148 C 257 143 244 149 241 160 C 230 159 220 167 219 178 C 208 180 200 190 201 201 C 191 206 186 217 189 228 C 179 234 175 246 180 257 C 171 265 169 278 176 288 L 176 300 L 110 300 Z"
          fill="#D8F5F0"
          opacity="0.92"
        />
      </g>
      <path
        d="M 276 236 L 276 302 C 276 310 285 314 291 309 L 331 277 C 336 273 336 267 331 263 L 291 231 C 285 226 276 230 276 236 Z"
        fill="#FFFFFF"
      />
    </svg>
  );
}
