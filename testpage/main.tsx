import React from 'react';
import { createRoot } from 'react-dom/client';
import DateRangePicker, { emptyRange, rangeDisplayValue } from '../src/components/DateRangePicker';
import '../src/index.css';

function App() {
  const [r, setR] = React.useState(emptyRange);
  return (
    <div className="p-8 max-w-md">
      <h1 className="text-xl font-bold mb-4">Test Range Picker</h1>
      <DateRangePicker value={r} onChange={setR} label="Период" />
      <pre id="json">{JSON.stringify({ s: r.start?.toISOString(), e: r.end?.toISOString(), disp: rangeDisplayValue(r) })}</pre>
    </div>
  );
}
createRoot(document.getElementById('root')!).render(<App />);
