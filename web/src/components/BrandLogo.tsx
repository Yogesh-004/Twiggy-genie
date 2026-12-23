import React from 'react';

interface BrandLogoProps {
  inverted?: boolean;
  compact?: boolean;
  onClick?: () => void;
}

export function BrandLogo({ inverted = false, compact = false, onClick }: BrandLogoProps) {
  const content = (
    <span className={`tg-logo ${inverted ? 'inverted' : ''}`}>
      <span className="tg-logo-mark" aria-hidden="true">
        <svg viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg">
          <rect width="36" height="36" rx="11" fill="#E85D04" />
          {/* Serving cloche + intelligent sparkle */}
          <path
            d="M9.5 23.5H26.5M11.5 20.5C11.5 16.9101 14.4101 14 18 14C21.5899 14 24.5 16.9101 24.5 20.5H11.5Z"
            stroke="#FFF4E8"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="18" cy="11.5" r="1.6" fill="#FFF4E8" />
          <path
            d="M27.2 8.2L27.9 10.1L29.8 10.8L27.9 11.5L27.2 13.4L26.5 11.5L24.6 10.8L26.5 10.1L27.2 8.2Z"
            fill="#FFF4E8"
          />
        </svg>
      </span>
      {!compact && (
        <span className="tg-logo-text">
          Twiggy <em>Genie</em>
        </span>
      )}
    </span>
  );

  if (onClick) {
    return (
      <button type="button" className="tg-logo-btn" onClick={onClick} aria-label="Twiggy Genie Home">
        {content}
      </button>
    );
  }
  return content;
}
