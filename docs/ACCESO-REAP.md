# Acceso para que REAP vea la app en vivo (≈ 10 minutos)

Lo hace Jordan. Claude no crea cuentas ni escribe contraseñas.

> **Orden:** primero el paso 1 (SQL), después el `git push` de la versión nueva, y recién ahí el resto.
> Si se sube la versión nueva sin el SQL, la pestaña «Obra» y la carpeta de cada obra fallan.

## 1. Actualizar la base (2 min)

1. En PowerShell, copia el script:
   ```powershell
   Get-Content -Raw -Encoding UTF8 "C:\Users\Jordan\Claude code\reap-asistencia\supabase\schema.sql" | Set-Clipboard
   ```
2. En [supabase.com/dashboard](https://supabase.com/dashboard), abre el proyecto **reap-asistencia** →
   menú izquierdo **SQL Editor** → **New query** → pega con Ctrl+V → **Run**.
3. Si avisa de *destructive operations*, pulsa **Run this query** (solo rehace reglas; no borra datos).
   Debe terminar en *Success. No rows returned*.

Se puede correr las veces que sea: no duplica nada.

## 2. Publicar la versión nueva

Con tu visto bueno, Claude hace el commit y el `git push`. En la pestaña **Actions** de GitHub espera el check verde (unos 2 min).

## 3. Etapas y avances de ejemplo (1 min)

1. Entra al panel: `https://jordantuesta.github.io/reap-asistencia/#/admin` con tu usuario.
2. **Configuración** → **Regenerar datos de demostración**.
   Las obras quedan con 9 etapas de ejemplo (de Replanteo a Entrega) y con avances de las últimas 3 semanas.
   Cuando REAP mande sus etapas reales, se cambian en **Obras** → lápiz de cada obra → **Etapas de la obra**.

## 4. Crear el usuario de REAP (3 min)

1. Supabase → **Authentication** → **Users** → botón **Add user** → **Create new user**.
2. **Email:** el correo que REAP te dé (por ejemplo, el de Rocío).
   **Password:** una contraseña que inventes tú, de 12 caracteres o más.
   Deja marcado **Auto Confirm User** → **Create user**.
3. Revisa que siga apagado **Authentication** → **Sign In / Providers** → **Allow new users to sign up**.
   Si está prendido, cualquiera podría crearse una cuenta de administrador.
4. Mándale a REAP el enlace del panel y el correo en un mensaje, y la contraseña en otro.

## 5. Qué va a ver REAP

- **Panel:** todo, igual que tú: en vivo, alertas, horas extra, contratos, reportes y **Obras** con la carpeta de
  cada obra (avances por día, por etapa y en Excel). También puede cambiar cosas: es el ambiente de prueba.
- **App del trabajador:** `https://jordantuesta.github.io/reap-asistencia/#/app`. Para probarla con su cara, en
  **Trabajadores** se elige un trabajador de prueba y se usan su DNI y su código de alta en el celular.

## Cuidados

- **Este proyecto es de prueba y está a tu nombre.** Los datos reales de REAP (DNI, rostros y contratos de sus
  trabajadores) van en el proyecto de Supabase Pro a nombre de REAP, como dice el contrato. Si mandan sus datos
  iniciales antes, guárdalos en tu laptop y no los cargues aquí.
- Cuando pasen al proyecto de REAP, borra este usuario: **Authentication** → **Users** → los tres puntos del
  usuario → **Delete user**.
- La contraseña no se escribe en el repositorio ni en los chats con Claude.
