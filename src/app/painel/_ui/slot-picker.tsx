import { formatTime } from '@/shared/time/zoned';
import { ui } from './styles';

/** Free start times as radio buttons, plus an "other time" field for fitting someone in. */
export function SlotPicker({ slots, selected }: { slots: Date[]; selected?: string }) {
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className={ui.h2}>Horário</legend>
      {slots.length === 0 ? (
        <p className="text-slate-600">Nenhum horário livre neste dia para este tipo.</p>
      ) : (
        <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5">
          {slots.map((slot) => {
            const time = formatTime(slot);
            return (
              <li key={time}>
                <label className="flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-2 py-3 font-mono has-checked:border-brand-600 has-checked:bg-brand-50">
                  <input
                    type="radio"
                    name="time"
                    value={time}
                    defaultChecked={time === selected}
                    className="size-4"
                  />
                  {time}
                </label>
              </li>
            );
          })}
        </ul>
      )}
      <label className={ui.label}>
        <span className={ui.labelText}>Outro horário (encaixe)</span>
        <input
          type="time"
          name="customTime"
          defaultValue={selected && !slots.some((s) => formatTime(s) === selected) ? selected : ''}
          className={ui.input}
        />
        <span className={ui.hint}>
          Se preencher, vale este horário. A dupla marcação continua bloqueada.
        </span>
      </label>
    </fieldset>
  );
}
