import { line } from 'axylo/charts/line';
import 'axylo/style.css';

line(document.querySelector<HTMLElement>('#chart')!, {
  label: 'Monthly visitors',
  data: { x: [1, 2, 3, 4], series: [{ name: 'Visitors', values: [4210, 4685, 5302, 5127] }] },
});
