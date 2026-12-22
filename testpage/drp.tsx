import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import DateRangePicker, { emptyRange, DateRange } from '../src/components/DateRangePicker';
import '../src/index.css';

function App() {
  const [r, setR] = useState<DateRange>(emptyRange);
  return (
    <div style={{ padding: 40, maxWidth: 500 }}>
      <h2>Dashboard period test</h2>
      <DateRangePicker label="Период (диапазон дат)" value={r} onChange={setR} />
      <p id="state">{JSON.stringify(r)}</p>
    </div>
  );
}
createRoot(document.getElementById('root')!).render(<App />);
