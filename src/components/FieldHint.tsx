import React from 'react';
import { HelpCircle } from 'lucide-react';

// Подсказка к полю/блоку: спрятана за значком «?», показывается в тултипе при наведении/фокусе
const FieldHint = ({ text, className = '' }: { text: React.ReactNode; className?: string }) => (
  <span className={`relative inline-flex items-center align-middle group ${className}`}>
    <button type="button" tabIndex={-1} aria-label="Подсказка"
      className="text-gray-300 hover:text-gray-500 focus:text-gray-500 outline-none leading-none">
      <HelpCircle className="w-3.5 h-3.5" />
    </button>
    <span role="tooltip"
      className="pointer-events-none absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 z-30 hidden group-hover:block group-focus-within:block">
      <span className="block w-max max-w-[280px] rounded-lg bg-gray-800 text-white text-xs font-normal leading-snug px-2.5 py-1.5 shadow-lg whitespace-normal text-left">
        {text}
      </span>
      <span className="block w-2 h-2 bg-gray-800 rotate-45 mx-auto -mt-1" />
    </span>
  </span>
);

export default FieldHint;
