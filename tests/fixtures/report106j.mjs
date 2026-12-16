const pdfTemplate = "JVBERi0xLjMKJZOMi54gUmVwb3J0TGFiIEdlbmVyYXRlZCBQREYgZG9jdW1lbnQgKG9wZW5zb3VyY2UpCjEgMCBvYmoKPDwKL0YxIDIgMCBSCj4+CmVuZG9iagoyIDAgb2JqCjw8Ci9CYXNlRm9udCAvSGVsdmV0aWNhIC9FbmNvZGluZyAvV2luQW5zaUVuY29kaW5nIC9OYW1lIC9GMSAvU3VidHlwZSAvVHlwZTEgL1R5cGUgL0ZvbnQKPj4KZW5kb2JqCjMgMCBvYmoKPDwKL0NvbnRlbnRzIDcgMCBSIC9NZWRpYUJveCBbIDAgMCA2MTIgNzkyIF0gL1BhcmVudCA2IDAgUiAvUmVzb3VyY2VzIDw8Ci9Gb250IDEgMCBSIC9Qcm9jU2V0IFsgL1BERiAvVGV4dCAvSW1hZ2VCIC9JbWFnZUMgL0ltYWdlSSBdCj4+IC9Sb3RhdGUgMCAvVHJhbnMgPDwKCj4+IAogIC9UeXBlIC9QYWdlCj4+CmVuZG9iago0IDAgb2JqCjw8Ci9QYWdlTW9kZSAvVXNlTm9uZSAvUGFnZXMgNiAwIFIgL1R5cGUgL0NhdGFsb2cKPj4KZW5kb2JqCjUgMCBvYmoKPDwKL0F1dGhvciAoYW5vbnltb3VzKSAvQ3JlYXRpb25EYXRlIChEOjIwMDAwMTAxMDAwMDAwKzAwJzAwJykgL0NyZWF0b3IgKGFub255bW91cykgL0tleXdvcmRzICgpIC9Nb2REYXRlIChEOjIwMDAwMTAxMDAwMDAwKzAwJzAwJykgL1Byb2R1Y2VyIChSZXBvcnRMYWIgUERGIExpYnJhcnkgLSBcKG9wZW5zb3VyY2VcKSkgCiAgL1N1YmplY3QgKHVuc3BlY2lmaWVkKSAvVGl0bGUgKHVudGl0bGVkKSAvVHJhcHBlZCAvRmFsc2UKPj4KZW5kb2JqCjYgMCBvYmoKPDwKL0NvdW50IDEgL0tpZHMgWyAzIDAgUiBdIC9UeXBlIC9QYWdlcwo+PgplbmRvYmoKNyAwIG9iago8PAovTGVuZ3RoIDIyNgo+PgpzdHJlYW0KMSAwIDAgMSAwIDAgY20gIEJUIC9GMSAxMiBUZiAxNC40IFRMIEVUCkJUIC9GMSAxMiBUZiAxNC40IFRMIEVUCkJUIDEgMCAwIDEgNTAgNzQwIFRtIChTSUUuMTA2SiBEYXRlIGRlIHJlZmVyZW5jZSBkZSBjYWxjdWwgOiAxOCBzZXB0ZW1icmUgMjAyNikgVGogVCogRVQKQlQgMSAwIDAgMSA1MCA3MjAgVG0gKFRhdXggZGUgcG9uY3R1YWxpdGUgQXJyaXZhZ2UgJSA4MSwwMCAlKSBUaiBUKiBFVAogCmVuZHN0cmVhbQplbmRvYmoKeHJlZgowIDgKMDAwMDAwMDAwMCA2NTUzNSBmIAowMDAwMDAwMDYxIDAwMDAwIG4gCjAwMDAwMDAwOTIgMDAwMDAgbiAKMDAwMDAwMDE5OSAwMDAwMCBuIAowMDAwMDAwMzkyIDAwMDAwIG4gCjAwMDAwMDA0NjAgMDAwMDAgbiAKMDAwMDAwMDcyMSAwMDAwMCBuIAowMDAwMDAwNzgwIDAwMDAwIG4gCnRyYWlsZXIKPDwKL0lEIApbPDFjMTc4MTk4ZmJkZmE1MWIyNTk5NWQ4OWQ0MTAyMDQzPjwxYzE3ODE5OGZiZGZhNTFiMjU5OTVkODlkNDEwMjA0Mz5dCiUgUmVwb3J0TGFiIGdlbmVyYXRlZCBQREYgZG9jdW1lbnQgLS0gZGlnZXN0IChvcGVuc291cmNlKQoKL0luZm8gNSAwIFIKL1Jvb3QgNCAwIFIKL1NpemUgOAo+PgpzdGFydHhyZWYKMTA1NgolJUVPRgo=";
export function small106jPdf(referenceDate, agencyCode = null) {
  const original = "18 septembre 2026";
  if (referenceDate.length !== original.length) throw new Error("PDF fixture needs an equally sized date");
  let pdf = Buffer.from(pdfTemplate, "base64").toString("latin1");
  if (!pdf.includes(original)) throw new Error("PDF template date not found");
  const originalByteLength = pdf.length;
  if (agencyCode) {
    // Add an agency Site line inside the valid synthetic PDF stream. Update its
    // byte length and the cross-reference start offset; no private 106J is used.
    const addedText = `BT 1 0 0 1 50 700 Tm (Site : STEF Transport AGEN [${agencyCode}]) Tj T* ET\n`;
    const length = pdf.match(/[/]Length ([0-9]+)/);
    if (!length || !pdf.includes("endstream")) throw new Error("PDF fixture has no editable stream");
    pdf = pdf.replace("endstream", addedText + "endstream");
    pdf = pdf.replace(length[0], `/Length ${Number(length[1]) + addedText.length}`);
  }
  // pdf-parse 1.1.1's historical PDF.js can mishandle a pooled small Buffer.
  // Pad the synthetic file with a legal PDF comment and update startxref,
  // so Multer creates a dedicated (>8k) underlying ArrayBuffer.
  const marker = "\nxref\n";
  const idx = pdf.indexOf(marker);
  const oldXref = pdf.match(/startxref\n(\d+)\n/);
  if (idx < 0 || !oldXref) throw new Error("PDF fixture lacks an xref table");
  const padding = "%" + " ".repeat(8192) + "\n";
  pdf = pdf.slice(0, idx + 1) + padding + pdf.slice(idx + 1);
  pdf = pdf.replace(/startxref\n\d+\n/, `startxref\n${Number(oldXref[1]) + (pdf.length - originalByteLength)}\n`);
  return Buffer.from(pdf.replace(original, referenceDate), "latin1");
}
