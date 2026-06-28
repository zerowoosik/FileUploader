FROM node:20-alpine

WORKDIR /app

COPY server.js /app/server.js

ENV NODE_ENV=production
ENV PORT=3000
ENV DATA_DIR=/data

EXPOSE 3000

CMD ["node", "server.js"]
