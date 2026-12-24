const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** Отдать человеку готовый файл; имя — какое увидят в «Загрузках». */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Сразу отозванный адрес Safari не успевает скачать.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Книга Excel, собранная в браузере. */
export const saveXlsx = (content: BlobPart, filename: string) => saveBlob(new Blob([content], { type: XLSX }), filename);

/** Файл, собранный сервером: содержимое — base64. */
export function saveBase64(base64: string, filename: string, type = XLSX): void {
  saveBlob(new Blob([Uint8Array.from(atob(base64), ch => ch.charCodeAt(0))], { type }), filename);
}
