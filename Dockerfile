FROM node:22-alpine
WORKDIR /app
RUN apk add --no-cache chromium
COPY package.json ./
RUN npm install --omit=dev
COPY index.html styles.css app.js minute-pdf.js server.js schema.sql manifest.webmanifest service-worker.js app-icon.svg ./
ENV PORT=80
EXPOSE 80
CMD ["node", "server.js"]
