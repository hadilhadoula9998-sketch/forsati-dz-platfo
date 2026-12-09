import React from 'react';

export const BrandLogo: React.FC<{ className?: string }> = ({ className = 'w-8 h-8' }) => (
  <svg
    viewBox="0 0 64 64"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    <rect width="64" height="64" rx="16" fill="#0F172A" />
    <rect x="6" y="6" width="52" height="52" rx="12" stroke="#0D9488" strokeWidth="2.5" />
    <path d="M20 19H44V26H27.5V30.5H40.5V37H27.5V46H20V19Z" fill="#14B8A6" />
    <circle cx="42" cy="42" r="5" fill="#F8FAFC" />
  </svg>
);
