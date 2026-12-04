const URL_PATTERN = /(https?:\/\/[^\s]+)/g;

/** A message's text with its links clickable (a trailing period is not part of the link). */
export function MessageText({ body }: { body: string }) {
  return (
    <p className="whitespace-pre-wrap break-words">
      {body.split(URL_PATTERN).map((part, index) => {
        if (index % 2 === 0) return part;
        const url = part.replace(/[.,]$/, '');
        return (
          <span key={index}>
            <a href={url} className="text-sky-800 underline">
              {url}
            </a>
            {part.slice(url.length)}
          </span>
        );
      })}
    </p>
  );
}
