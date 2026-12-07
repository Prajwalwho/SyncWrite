import React from 'react';

const COLORS = ['#2C4A7C', '#2a9d8f', '#8338ec', '#e76f51', '#457b9d', '#6a994e'];

export const colorFor = (text = '') =>
  COLORS[[...text].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % COLORS.length];

// A round badge with the person's first letter
const Avatar = ({ name, color, size = 'md', title }) => (
  <span
    className={`avatar avatar-${size}`}
    style={{ backgroundColor: color || colorFor(name) }}
    title={title || name}
  >
    {(name || '?').trim().charAt(0).toUpperCase()}
  </span>
);

export default Avatar;