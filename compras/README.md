# 🛒 KART. — Minimalist Smart Shopping & Budget Tracker (Firebase Architecture)

**KART.** es una aplicación web minimalista (PWA-ready) diseñada para planificar las compras de tu casa, controlar el presupuesto en tiempo real mientras tachas artículos en el supermercado (sin sustos en la caja) y llevar un historial completo de gastos por fechas con cuentas independientes por usuario.

---

## 📁 1. Estructura del Proyecto

```text
compras/
├── index.html               # App shell minimalista (Auth, Mi Compra, Historial, Cuenta, Modales)
├── styles.css               # Sistema de diseño Blanco & Negro + Verde KART (#67be1b)
├── logo.svg                 # Logo vectorial liso en verde (#67be1b) sobre fondo blanco
├── manifest.json            # Manifiesto PWA para instalar en el teléfono
├── firestore.rules          # Reglas de seguridad de Cloud Firestore con validación de tipos y límites
├── firebase.json            # Configuración lista para desplegar en Firebase Hosting + Firestore
├── README.md                # Esta guía de arquitectura, flujo e implementación
├── js/
│   ├── validators.js        # Motor de validaciones exhaustivas y aritmética financiera en centavos
│   ├── store.js             # Motor dual: Firebase Cloud (Auth + Firestore Offline) + Local multi-cuenta
│   └── app.js               # Controlador de UI, modos Planificar/En el Súper, Historial y Respaldos
└── tests/
    └── validators.test.js   # Suite automatizada de pruebas unitarias (Node.js built-in test runner)
```

---

## 🎨 2. Filosofía de Diseño & Identidad Visual

- **Paleta Monocromática con Acento Único**:
  - **Blanco puro (`#FFFFFF`)** como lienzo principal.
  - **Negro tinta (`#0A0A0A`)** y grises arquitectónicos (`#F7F7F8`, `#E4E4E7`, `#52525B`) con bordes nítidos de `1px`.
  - **Verde KART (`#67be1b`)** en el logo liso sobre fondo blanco, botones primarios, checks de artículos comprados y barra de presupuesto saludable.
  - **Alertas semánticas de presupuesto**: Ámbar (`#D97706`) al alcanzar `85%` del presupuesto y Rojo (`#DC2626`) si se supera el `100%`.
- **Números tabulares (`tabular-nums`)** en todos los totales, subtotales y cantidades para lectura instantánea sin saltos visuales.
- **Diseño Mobile-First para usar con una mano en el supermercado**:
  - **HUD de Presupuesto Fijo (Sticky)**: Muestra en vivo *En carrito (real)*, *Disponible / Excedido*, *Presupuesto* y *Proyección total* (sumando precios reales ya tachados + estimados pendientes).
  - **Navegación inferior en móvil** y barra flotante de cierre de compra al tener artículos en el carrito.

---

## 🏗️ 3. Arquitectura Backend en Firebase (Auth + Cloud Firestore)

KART está preparada para producción con **Firebase Authentication** (Correo/Contraseña multi-cuenta) y **Cloud Firestore** con **persistencia offline (`enablePersistence`)** y sincronización en vivo (`onSnapshot`), para que nunca pierdas tu lista dentro de un supermercado sin señal.

### Modelo de Datos en Firestore

```text
users/
  └── {uid}/
        ├── profile/
        │     └── settings: {
        │           displayName: string,          // 2..40 chars
        │           email: string,                // 5..120 chars
        │           currency: string,             // '$', '€', 'MX$', 'COP$', 'S/', 'Q', 'ARS$', '£'
        │           defaultBudget: number,        // > 0 && <= 1,000,000
        │           updatedAt: string (ISO)
        │         }
        ├── activeSession/
        │     └── current: {
        │           title: string,                // 2..60 chars
        │           budget: number,               // > 0 && <= 1,000,000
        │           mode: "planning" | "shopping",
        │           items: Array<ShoppingItem>,   // máx. 200 artículos
        │           createdAt: string (ISO),
        │           updatedAt: string (ISO)
        │         }
        └── purchaseHistory/
              └── {purchaseId}: {                 // Documentos inmutables (no update)
                    title: string,
                    storeName: string,            // máx. 50 chars
                    dateISO: string,              // YYYY-MM-DD
                    completedAt: string (ISO),
                    budget: number,
                    totalSpent: number,
                    totalSavedOrOver: number,
                    itemsBoughtCount: number,     // >= 1
                    itemsPendingCount: number,
                    items: Array<BoughtItem>,
                    pendingItemsSnapshot: Array<PendingItem>
                  }
```

---

## 🛡️ 4. Matriz de Validaciones Implementadas

Todas las validaciones viven en `js/validators.js` (y se refuerzan en el servidor mediante `firestore.rules`):

1. **Precisión Financiera**: Toda la suma de montos se ejecuta en **centavos enteros** (`toCents` / `fromCents`) para eliminar errores de punto flotante (`0.1 + 0.2 !== 0.30000000000000004`). Soporte nativo para separador decimal con punto o coma (`150.50`, `150,50`, `1.250,75`).
2. **Cuentas y Autenticación**:
   - Validación estricta de email, contraseñas de mínimo 6 caracteres (sin solo espacios), medidor de fortaleza y confirmación de igualdad.
   - Hash SHA-256 con *salt* por usuario en Modo Local y aislamiento total de datos por `uid`.
   - Protección XSS (`escapeHtml`) en toda interpolación de texto del usuario.
3. **Presupuesto y Lista**:
   - Presupuesto estrictamente `> 0` y `<= 1,000,000`.
   - Límite de 200 artículos por lista activa (protege el límite de 1 MB de Firestore).
   - Validación inteligente de unidades: exige **números enteros** para unidades discretas (`u`, `paq`, `caja`, `bot`) y permite **decimales** (hasta 3 decimales) para peso/volumen (`kg`, `g`, `L`, `ml`).
   - **Detección de duplicados sin acentos** (`"Jamón"` detecta `"jamon"`): ofrece **Sumar cantidad** al artículo existente o **Agregar aparte**.
4. **Tachado en Vivo ("En el Súper")**:
   - Exige confirmar el precio real (`> 0`) al tachar un producto para que el total sea 100% real antes de pasar a caja (o marcar explícitamente la casilla **"Es gratis / 2x1 / Cupón ($0.00)"**).
   - Permite ingresar **Precio por unidad** o **Precio total del paquete** (calculando el unitario automáticamente) y muestra en vivo el **impacto sobre tu presupuesto restante** antes de confirmar.
5. **Cierre de Compra e Historial**:
   - Impide cerrar compras con 0 artículos tachados; valida fechas de calendario reales (rechaza ej. `2026-02-30`).
   - Pregunta explícitamente si conservar los artículos pendientes para la próxima lista o empezar vacía.
   - Valida rangos de fecha (`Desde <= Hasta`), sanitiza exportación **CSV** contra inyección de fórmulas (`=`, `+`, `-`, `@`) y valida el esquema completo al importar respaldos **JSON**.

---

## 🚀 5. Guía Paso a Paso para Ponerla en Marcha

### Opción A: Probar al Instante (Modo Local Multi-Cuenta)
1. Sirve la carpeta localmente (recomendado) o abre `index.html` directamente en tu navegador:
   ```bash
   npx serve .
   ```
2. Crea tu cuenta con tu nombre, correo, contraseña, moneda y presupuesto base.
3. Todas las funciones (múltiples cuentas, planificar, tachar con precio real, historial por fechas, exportar CSV y respaldos JSON) funcionan de inmediato.

### Opción B: Conectar tu Proyecto Real de Firebase
1. Entra a [Firebase Console](https://console.firebase.google.com/) y crea un proyecto (ej. `kart-compras`).
2. Ve a **Build -> Authentication -> Sign-in method** y habilita **Correo electrónico/contraseña**.
3. Ve a **Build -> Firestore Database** y crea la base de datos en modo producción.
4. Despliega las reglas de seguridad de `firestore.rules` (o cópialas en la pestaña *Rules* de Firestore en la consola):
   ```bash
   firebase login
   firebase init   # Selecciona Firestore y Hosting apuntando a esta carpeta (sin sobrescribir index.html ni firestore.rules)
   firebase deploy --only firestore:rules
   ```
5. En **Project Settings -> Your apps -> Web app**, copia el bloque `firebaseConfig`.
6. Conéctalo de cualquiera de estas dos formas:
   - **Desde la app**: Haz clic en el botón **Local / Configurar Firebase Cloud** y pega directamente el bloque `firebaseConfig` (acepta JSON o el bloque JS copiado tal cual de la consola).
   - **Fijo en código para producción**: Pega el objeto en la constante `DEFAULT_FIREBASE_CONFIG` dentro de `js/store.js` y despliega con `firebase deploy`.

> **Nota importante sobre Firebase Auth**: Firebase requiere ejecutarse sobre `http://localhost` o `https://` (por seguridad del navegador no opera bajo `file://`). Si abres `index.html` con doble clic, usa el Modo Local; para Firebase Cloud sirve la carpeta con `npx serve .` o `firebase serve`.

---

## 🔄 6. Flujo de Uso Paso a Paso

1. **Antes de ir a comprar (`Planificar`)**:
   - Define el título y presupuesto tocando el encabezado de tu tarjeta de presupuesto.
   - Agrega los productos que necesitas con cantidad, unidad, categoría y precio estimado opcional (si ya compraste ese producto antes, KART recuerda su categoría, unidad y último precio real).
2. **Al entrar al supermercado (`En el Súper`)**:
   - Cambia el selector superior a **En el Súper**.
   - Conforme agregues productos a tu carrito físico, tócalos en pantalla: confirma la cantidad final y el precio real de la etiqueta (por unidad o precio total del paquete).
   - Revisa al instante el **Total en carrito** y tu **Disponible**. Si agregas algo fuera de la lista, usa el botón **+ Imprevisto**.
3. **Al llegar a la caja (`Finalizar y Guardar`)**:
   - Pulsa **Finalizar y Guardar** en la barra inferior.
   - Registra el nombre de la tienda (opcional), confirma la fecha y elige si conservar los productos que quedaron pendientes para tu siguiente visita.
4. **Control mensual (`Historial`)**:
   - Consulta tus compras agrupadas por mes, filtra por rango de fechas, busca por tienda o producto, revisa cada ticket detallado, **reutiliza cualquier compra pasada como nueva lista** con un clic o **exporta a CSV**.

---

## 🧪 7. Ejecutar Pruebas Automatizadas de Validación

Con Node.js instalado (`v18+`), puedes verificar toda la matriz de validaciones y cálculos financieros:

```bash
node --test tests/validators.test.js
```
