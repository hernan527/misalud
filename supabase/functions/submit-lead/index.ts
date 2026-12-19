const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  const requestId = crypto.randomUUID();
  const start = Date.now();
  function log(
    event: string,
    fields: Record<string, unknown> = {},
    failed = false,
  ) {
    const line = JSON.stringify({
      event,
      requestId,
      ms: Date.now() - start,
      ...fields,
    });
    if (failed) console.error(line);
    else console.log(line);
  }
  function reply(status: number, error?: string) {
    return Response.json(
      error ? { error, requestId } : { ok: true, requestId },
      {
        status,
        headers: corsHeaders,
      },
    );
  }
  if (request.method !== "POST") return reply(405, "Método no permitido.");
  log("recibido");
  let lead: Record<string, unknown>;
  try {
    lead = await request.json();
    if (!lead || typeof lead !== "object" || Array.isArray(lead)) {
      throw new Error();
    }
  } catch {
    log("json_invalido", {}, true);
    return reply(400, "Datos inválidos.");
  }

  const formulario = String(lead.formulario ?? "completo").trim().toLowerCase();
  if (formulario !== "completo" && formulario !== "whatsapp") {
    log("formulario_invalido", {}, true);
    return reply(400, "Tipo de formulario no válido.");
  }
  const secretName = formulario === "whatsapp"
    ? "LEADS_WEBHOOK_URL_WHATSAPP"
    : "LEADS_WEBHOOK_URL";
  const context = { formulario, secretName };
  const name = String(lead.Name ?? lead.name ?? "").trim();
  const phone = String(lead.telefone ?? "").trim();
  const email = String(lead.email ?? "").trim();
  if (!name || !phone || (formulario === "completo" && !email)) {
    log("datos_incompletos", {
      ...context,
      faltaNombre: !name,
      faltaTelefono: !phone,
      faltaCorreo: !email,
    }, true);
    return reply(400, "Revisá los datos del formulario.");
  }

  const webhookUrl = Deno.env.get(secretName)?.trim();
  if (!webhookUrl || !URL.canParse(webhookUrl)) {
    log("secreto_ausente_o_invalido", context, true);
    return reply(503, "El servicio de envío no está configurado.");
  }
  const path = new URL(webhookUrl).pathname;
  const ruta = path.includes("/webhook-test/")
    ? "prueba"
    : path.includes("/webhook/")
    ? "produccion"
    : "otra";
  log("envio_n8n", { ...context, ruta, conReferencia: Boolean(lead.cref) });

  try {
    const response = await fetch(webhookUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Request-Id": requestId,
      },
      body: JSON.stringify({ ...lead, formulario }),
      redirect: "manual",
      signal: AbortSignal.timeout(12000),
    });
    const tipo = response.headers.get("content-type")?.split(";")[0].trim()
      .toLowerCase();
    const redireccion = response.status >= 300 && response.status < 400;
    const html = tipo === "text/html" || tipo === "application/xhtml+xml";
    const fallo = !response.ok || html;
    log("respuesta_n8n", {
      ...context,
      status: response.status,
      redireccion,
      formato: html ? "html" : tipo === "application/json" ? "json" : "otro",
    }, fallo);
    await response.body?.cancel().catch(() => {});
    if (fallo) return reply(502, "No se pudo confirmar el envío.");
    // El contacto ya fue aceptado. Nunca reenviar el formulario por un fallo de atribución.
    if (typeof lead.cref === "string" && lead.cref) {
      const key = Deno.env.get("REFERIDOS_SIGNUP_KEY")?.trim();
      if (!key) {
        log("registro_referido", { formulario, resultado: "sin_clave" }, true);
      } else {
        try {
          const alta = await fetch("https://apigratificame.saludok.com.ar/api/team-requests/_signup", {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-Signup-Key": key },
            body: JSON.stringify({ cref: lead.cref }),
            redirect: "error",
            signal: AbortSignal.timeout(10000),
          });
          const registro = await alta.json().catch(() => null);
          const resultado = registro?.outcome ?? "sin_confirmacion";
          log("registro_referido", {
            formulario, status: alta.status, resultado, repetido: registro?.replayed === true,
          }, !alta.ok || resultado === "sin_confirmacion");
        } catch {
          log("registro_referido", { formulario, resultado: "error_conexion" }, true);
        }
      }
    } else {
      log("registro_referido", { formulario, resultado: "sin_referencia" });
    }
    return reply(200);
  } catch (error) {
    const timeout = error instanceof Error &&
      ["TimeoutError", "AbortError"].includes(error.name);
    log(timeout ? "tiempo_agotado" : "error_conexion", context, true);
    return reply(502, "No se pudo conectar con el servicio.");
  }
});
