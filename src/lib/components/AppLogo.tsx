import React from 'react';

interface AppLogoProps {
  className?: string;
  size?: string | number;
  color?: string;
  rotate?: boolean;
  /** Accessible name. Without one the logo is decorative and hidden from assistive tech. */
  title?: string;
}

// Follows the surrounding text colour by default, so it works in light and dark mode.
const AppLogo: React.FC<AppLogoProps> = ({ className, size, color = 'currentColor', rotate, title }) => {
  // Calculate positions for 8 vertices on a circle
  const centerX = 100;
  const centerY = 100;
  const radius = 80;
  const vertices = [];
  
  // Create 8 vertices positioned in a circle
  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * 2 * Math.PI;
    vertices.push({
      x: centerX + radius * Math.cos(angle),
      y: centerY + radius * Math.sin(angle)
    });
  }

  // Connect every pair except east–west (0, 4) and south–north (2, 6).
  const edges = [];
  for (let i = 0; i < vertices.length; i++) {
    for (let j = i + 1; j < vertices.length; j++) {
      if ((i === 0 && j === 4) || (i === 2 && j === 6)) continue;
      edges.push({
        x1: vertices[i].x,
        y1: vertices[i].y,
        x2: vertices[j].x,
        y2: vertices[j].y
      });
    }
  }

  return (
    <svg
      width="200"
      height="200"
      viewBox="0 0 200 200"
      className={[className, rotate ? 'app-logo-rotating' : ''].filter(Boolean).join(' ') || undefined}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      focusable="false"
      style={{
        width: size || '100%',
        height: size || '100%',
        animation: rotate ? 'app-logo-rotate 10s linear infinite' : undefined,
      }}
    >
      <style>
        {`
          @keyframes app-logo-rotate {
            from { transform: rotate(0deg); }
            to { transform: rotate(360deg); }
          }
          /* No spinning for people who ask for less motion (WCAG 2.3.3). */
          @media (prefers-reduced-motion: reduce) {
            .app-logo-rotating { animation: none !important; }
          }
        `}
      </style>
      <g>
        {/* Background circle */}
        <circle cx={centerX} cy={centerY} r={radius + 10} fill={'transparent'} />
        
        {/* Edges */}
        {edges.map((edge, index) => (
          <line
            key={`edge-${edge.x1}-${edge.y1}-${edge.x2}-${edge.y2}`}
            x1={edge.x1}
            y1={edge.y1}
            x2={edge.x2}
            y2={edge.y2}
            stroke={color}
            strokeWidth="1.5"
            opacity="0.7"
          />
        ))}
        
        {/* Vertices */}
        {vertices.map((vertex, index) => (
          <circle
            key={`vertex-${vertex.x}-${vertex.y}`}
            cx={vertex.x}
            cy={vertex.y}
            r="6"
            fill={color}
          />
        ))}
      </g>
    </svg>
  );
};

export default AppLogo;
