FROM node:22-bookworm-slim

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY . .

# WhatsApp session folder (Railway volume "whatsapp-auth" mounts over it).
RUN mkdir -p auth

EXPOSE 3000
CMD ["npm", "start"]
