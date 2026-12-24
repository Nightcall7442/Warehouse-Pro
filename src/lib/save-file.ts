/** Отдать человеку файл, собранный сервером: содержимое — base64, имя — какое увидят в «Загрузках». */
export function saveBase64(base64: string, filename: string, type = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"): void {
  const bytes = Uint8Array.from(atob(base64), ch => ch.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Сразу отозванный адрес Safari не успевает скачать.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
